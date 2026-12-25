// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// A simple miner. It asks a node on this computer for work, and sends the blocks that it finds back.

#include <bitcoin-build-config.h> // IWYU pragma: keep

#include <addresstype.h>
#include <arith_uint256.h>
#include <chainparams.h>
#include <chainparamsbase.h>
#include <clientversion.h>
#include <common/args.h>
#include <common/system.h>
#include <consensus/merkle.h>
#include <core_io.h>
#include <key_io.h>
#include <netbase.h>
#include <pow.h>
#include <pow_randomx.h>
#include <primitives/block.h>
#include <randomx.h>
#include <rpc/request.h>
#include <script/script.h>
#include <streams.h>
#include <tinyformat.h>
#include <univalue.h>
#include <util/exception.h>
#include <util/sock.h>
#include <util/strencodings.h>
#include <util/string.h>
#include <util/threadinterrupt.h>
#include <util/translation.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <iostream>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#ifdef WIN32
#include <windows.h>
#else
#include <unistd.h>
#endif

const TranslateFn G_TRANSLATION_FUN{nullptr};

namespace {
using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;

std::atomic<bool> g_stop{false};
void OnSignal(int) { g_stop = true; }

void Say(const std::string& text)
{
    static std::mutex mutex;
    std::lock_guard lock{mutex};
    std::cout << FormatISO8601DateTime(GetTime()).substr(11, 8) << "  " << text << std::endl;
}

/** An answer of the node that is an error, as opposed to no answer. */
struct NodeError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

UniValue Call(const std::string& method, const UniValue& params)
{
    std::string auth;
    if (gArgs.GetArg("-rpcpassword", "").empty()) {
        // The node writes this file at each start.
        if (GetAuthCookie(auth) != AuthCookieResult::Ok) throw std::runtime_error("no node found on this computer. Start vigilumd first, with the same network and -datadir");
    } else {
        auth = gArgs.GetArg("-rpcuser", "") + ":" + gArgs.GetArg("-rpcpassword", "");
    }
    const std::string host{gArgs.GetArg("-rpcconnect", "127.0.0.1")};
    const auto service{Lookup(host, gArgs.GetIntArg("-rpcport", BaseParams().RPCPort()), /*fAllowLookup=*/true)};
    if (!service) throw std::runtime_error("unknown address of the node: " + host);
    const auto sock{ConnectDirectly(*service, /*manual_connection=*/true)};
    if (!sock) throw std::runtime_error("the node does not answer");

    const std::string body{JSONRPCRequestObj(method, params, 1).write()};
    const std::string request{strprintf("POST / HTTP/1.1\r\nHost: %s\r\nConnection: close\r\nContent-Type: application/json\r\nAuthorization: Basic %s\r\nContent-Length: %d\r\n\r\n%s", host, EncodeBase64(auth), body.size(), body)};
    CThreadInterrupt interrupt;
    sock->SendComplete(std::span<const char>{request}, 60s, interrupt);

    std::string reply;
    size_t body_at{std::string::npos}, length{0};
    const auto deadline{Clock::now() + 120s};
    while (body_at == std::string::npos || reply.size() < body_at + length) {
        Sock::Event event{0};
        if (Clock::now() > deadline || !sock->Wait(1s, Sock::RecvEvent, &event)) throw std::runtime_error("the node does not answer in time");
        if (!event) continue;
        char part[16384];
        const auto size{sock->Recv(part, sizeof(part), 0)};
        if (size <= 0) break;
        reply.append(part, size);
        if (body_at == std::string::npos && (body_at = reply.find("\r\n\r\n")) != std::string::npos) {
            const std::string headers{ToLower(reply.substr(0, body_at))};
            body_at += 4;
            const auto at{headers.find("content-length:")};
            if (at == std::string::npos) throw std::runtime_error("strange answer of the node");
            length = ToIntegral<size_t>(util::TrimStringView(std::string_view{headers}.substr(at + 15, headers.find("\r\n", at) - at - 15))).value_or(0);
        }
    }
    if (body_at == std::string::npos || reply.size() < body_at + length) throw std::runtime_error("the node closed the connection");
    if (reply.starts_with("HTTP/1.1 401")) throw std::runtime_error("the node does not accept the password");
    UniValue answer;
    if (!answer.read(reply.substr(body_at, length)) || !answer.isObject()) throw std::runtime_error("strange answer of the node");
    const UniValue& error{answer.find_value("error")};
    if (!error.isNull()) throw NodeError(error.isObject() ? error.find_value("message").get_str() : error.write());
    return answer.find_value("result");
}

UniValue Array(const std::vector<UniValue>& values = {})
{
    UniValue result{UniValue::VARR};
    for (const auto& value : values) result.push_back(value);
    return result;
}

/** Work for all threads: one block for each, that differs in the coinbase transaction. */
struct Job {
    std::vector<CBlock> blocks;
    arith_uint256 target;
    int height;
    int64_t min_time;
};

std::shared_ptr<const Job> MakeJob(const UniValue& work, const CScript& script, size_t threads)
{
    auto job{std::make_shared<Job>()};
    CBlock block;
    block.nVersion = work.find_value("version").getInt<int32_t>();
    block.hashPrevBlock = uint256::FromHex(work.find_value("previousblockhash").get_str()).value();
    block.nTime = work.find_value("curtime").getInt<uint32_t>();
    block.nBits = ToIntegral<uint32_t>(work.find_value("bits").get_str(), 16).value();
    job->target = DeriveTarget(block.nBits, Params().GetConsensus().powLimit).value();
    job->height = work.find_value("height").getInt<int>();
    job->min_time = work.find_value("mintime").getInt<int64_t>();

    block.vtx.emplace_back();
    for (const UniValue& entry : work.find_value("transactions").getValues()) {
        CMutableTransaction tx;
        if (!DecodeHexTx(tx, entry.find_value("data").get_str())) throw std::runtime_error("strange transaction from the node");
        block.vtx.push_back(MakeTransactionRef(std::move(tx)));
    }
    CMutableTransaction coinbase;
    coinbase.vin.resize(1);
    coinbase.vin[0].nSequence = CTxIn::MAX_SEQUENCE_NONFINAL;
    coinbase.vin[0].scriptWitness.stack.emplace_back(32);
    coinbase.nLockTime = job->height - 1;
    // Exactly this amount: a block that takes less is invalid too.
    coinbase.vout.emplace_back(work.find_value("coinbasevalue").getInt<int64_t>(), script);
    const auto commitment{ParseHex(work.find_value("default_witness_commitment").get_str())};
    coinbase.vout.emplace_back(0, CScript{commitment.begin(), commitment.end()});
    for (size_t i{0}; i < threads; ++i) {
        coinbase.vin[0].scriptSig = CScript{} << job->height << std::vector<unsigned char>{'V', static_cast<unsigned char>(i), static_cast<unsigned char>(i >> 8)};
        block.vtx[0] = MakeTransactionRef(coinbase);
        block.hashMerkleRoot = BlockMerkleRoot(block);
        job->blocks.push_back(block);
    }
    return job;
}

class Miner
{
    const size_t m_threads;
    const bool m_light;
    std::mutex m_mutex;
    std::condition_variable m_wake;
    std::shared_ptr<const Job> m_job;   // guarded by m_mutex
    uint64_t m_job_id{0};               // changes with m_job
    size_t m_busy{0};                   // guarded by m_mutex
    bool m_quit{false};                 // guarded by m_mutex
    std::atomic<uint64_t> m_newest{0};
    std::atomic<int64_t> m_epoch{-1};
    std::vector<std::thread> m_workers;

    randomx_flags m_flags{RANDOMX_FLAG_DEFAULT};
    randomx_cache* m_cache{nullptr};
    randomx_dataset* m_dataset{nullptr};
    std::vector<randomx_vm*> m_vms;

    void Free()
    {
        for (randomx_vm* vm : m_vms) randomx_destroy_vm(vm);
        m_vms.clear();
        if (m_dataset) randomx_release_dataset(m_dataset);
        if (m_cache) randomx_release_cache(m_cache);
        m_dataset = nullptr;
        m_cache = nullptr;
    }

    /** Try one combination of settings. */
    bool Prepare(const uint256& key, randomx_flags flags)
    {
        Free();
        m_flags = flags;
        // The cache does not need large pages: it is only used to calculate the dataset.
        const bool fast{(flags & RANDOMX_FLAG_FULL_MEM) != 0};
        m_cache = randomx_alloc_cache(fast ? static_cast<randomx_flags>(flags & ~RANDOMX_FLAG_LARGE_PAGES) : flags);
        if (!m_cache) return false;
        if (fast && !(m_dataset = randomx_alloc_dataset(flags))) return false;
        randomx_init_cache(m_cache, key.data(), key.size());
        if (fast) {
            // For a few seconds this uses the whole processor.
            const unsigned long items{randomx_dataset_item_count()};
            const unsigned long parts{std::max(1U, std::thread::hardware_concurrency())};
            std::vector<std::thread> threads;
            for (unsigned long i{0}; i < parts; ++i) {
                const unsigned long begin{static_cast<unsigned long>(uint64_t{items} * i / parts)}, end{static_cast<unsigned long>(uint64_t{items} * (i + 1) / parts)};
                threads.emplace_back([this, begin, end] { randomx_init_dataset(m_dataset, m_cache, begin, end - begin); });
            }
            for (auto& thread : threads) thread.join();
            randomx_release_cache(m_cache);
            m_cache = nullptr;
        }
        for (size_t i{0}; i < m_threads; ++i) {
            randomx_vm* vm{randomx_create_vm(flags, m_cache, m_dataset)};
            if (!vm) return false;
            m_vms.push_back(vm);
        }
        return true;
    }

    void Work(size_t index)
    {
        uint64_t done{0};
        while (true) {
            std::shared_ptr<const Job> job;
            uint64_t id;
            {
                std::unique_lock lock{m_mutex};
                m_wake.wait(lock, [&] { return m_quit || (m_job && m_job_id != done); });
                if (m_quit) return;
                job = m_job;
                id = m_job_id;
                ++m_busy;
            }
            Mine(index, *job, id);
            done = id;
            std::lock_guard lock{m_mutex};
            --m_busy;
            m_wake.notify_all();
        }
    }

    void Mine(size_t index, const Job& job, uint64_t id)
    {
        CBlockHeader header{job.blocks[index]};
        const int64_t offset{int64_t{header.nTime} - GetTime()}; // follow the clock of the node
        for (uint32_t nonce{0}; m_newest == id; ++nonce) {
            if (nonce % 64 == 0) {
                header.nTime = std::max({job.min_time, int64_t{header.nTime}, GetTime() + offset});
                if (GetRandomXEpoch(header) != m_epoch) return; // the main thread prepares the key of the next week
            }
            header.nNonce = nonce;
            DataStream stream;
            stream << header;
            uint256 hash;
            randomx_calculate_hash(m_vms[index], stream.data(), stream.size(), hash.data());
            ++m_hashes;
            if (UintToArith256(hash) > job.target) continue;
            // The other threads stop: a second block at the same height is worth nothing.
            uint64_t expected{id};
            if (!m_newest.compare_exchange_strong(expected, 0)) return;
            CBlock block{job.blocks[index]};
            block.nTime = header.nTime;
            block.nNonce = nonce;
            Submit(block, job.height);
            return;
        }
    }

    void Submit(const CBlock& block, int height)
    {
        DataStream stream;
        stream << TX_WITH_WITNESS(block);
        const std::string hex{HexStr(stream)};
        for (int attempt{0}; attempt < 5 && !g_stop; ++attempt) {
            try {
                const UniValue result{Call("submitblock", Array({hex}))};
                if (result.isNull()) {
                    ++m_found;
                    Say(strprintf("FOUND BLOCK %d: %s", height, block.GetHash().ToString()));
                } else if (result.get_str() == "inconclusive" || result.get_str() == "duplicate") {
                    Say(strprintf("Block %d came just too late: another miner was first", height));
                } else {
                    ++m_refused;
                    Say(strprintf("The node refused block %d: %s", height, result.get_str()));
                }
                return;
            } catch (const std::exception& e) {
                Say(strprintf("Could not send block %d: %s", height, e.what()));
                std::this_thread::sleep_for(1s);
            }
        }
    }

public:
    std::atomic<uint64_t> m_hashes{0}, m_found{0}, m_refused{0};

    Miner(size_t threads, bool light) : m_threads{threads}, m_light{light}
    {
        for (size_t i{0}; i < m_threads; ++i) m_workers.emplace_back([this, i] { Work(i); });
    }
    ~Miner()
    {
        Pause();
        Quit();
        for (auto& worker : m_workers) worker.join();
        Free();
    }
    void Quit()
    {
        std::lock_guard lock{m_mutex};
        m_quit = true;
        m_wake.notify_all();
    }

    /** Stop all threads and wait until they do nothing. */
    void Pause()
    {
        std::unique_lock lock{m_mutex};
        m_job = nullptr;
        m_newest = ++m_job_id;
        m_wake.wait(lock, [&] { return m_busy == 0; });
    }

    void SetJob(std::shared_ptr<const Job> job)
    {
        const int64_t epoch{GetRandomXEpoch(job->blocks[0])};
        if (epoch != m_epoch) {
            Pause();
            Say("Preparing the memory for this week. This can take a minute...");
            const auto start{Clock::now()};
            const uint256 key{GetRandomXKey(epoch)};
            const unsigned int best{static_cast<unsigned int>(randomx_get_flags() | RANDOMX_FLAG_V2 | RANDOMX_FLAG_SECURE)};
            const unsigned int plain{best & ~static_cast<unsigned int>(RANDOMX_FLAG_JIT | RANDOMX_FLAG_SECURE)};
            std::vector<unsigned int> options;
            if (!m_light) options = {best | RANDOMX_FLAG_FULL_MEM | RANDOMX_FLAG_LARGE_PAGES, best | RANDOMX_FLAG_FULL_MEM};
            options.insert(options.end(), {best, plain});
            if (std::ranges::none_of(options, [&](unsigned int flags) { return Prepare(key, static_cast<randomx_flags>(flags)); })) {
                throw std::runtime_error("not enough memory: at least 256 MB is needed");
            }
            m_epoch = epoch;
            Say(strprintf("Ready after %d s: %s", std::chrono::duration_cast<std::chrono::seconds>(Clock::now() - start).count(),
                          !(m_flags & RANDOMX_FLAG_FULL_MEM) ? "light mode with 256 MB, which is much slower" : (m_flags & RANDOMX_FLAG_LARGE_PAGES) ? "fast mode with 2.1 GB and large pages" : "fast mode with 2.1 GB"));
        }
        std::lock_guard lock{m_mutex};
        m_job = std::move(job);
        m_newest = ++m_job_id;
        m_wake.notify_all();
    }
};

void SetupArgs(ArgsManager& args)
{
    SetupHelpOptions(args);
    SetupChainParamsBaseOptions(args);
    args.AddArg("-version", "Print version and exit", ArgsManager::ALLOW_ANY, OptionsCategory::OPTIONS);
    args.AddArg("-address=<address>", "Your Vigilum address, which receives the rewards. Asked for if you leave it out", ArgsManager::ALLOW_ANY, OptionsCategory::OPTIONS);
    args.AddArg("-threads=<n>", "How many threads work at the same time (default: half of what the processor has)", ArgsManager::ALLOW_ANY, OptionsCategory::OPTIONS);
    args.AddArg("-light", "Use 256 MB of memory in place of 2.1 GB. Much slower", ArgsManager::ALLOW_ANY, OptionsCategory::OPTIONS);
    args.AddArg("-blocks=<n>", "Stop after finding this many blocks (default: 0, never)", ArgsManager::ALLOW_ANY, OptionsCategory::OPTIONS);
    args.AddArg("-conf=<file>", "Configuration file of the node", ArgsManager::ALLOW_ANY, OptionsCategory::OPTIONS);
    args.AddArg("-datadir=<dir>", "Data directory of the node", ArgsManager::ALLOW_ANY, OptionsCategory::OPTIONS);
    args.AddArg("-rpcconnect=<ip>", "Address of the node (default: 127.0.0.1). The connection is not encrypted, so use your own computer", ArgsManager::ALLOW_ANY, OptionsCategory::OPTIONS);
    args.AddArg("-rpcport=<port>", "RPC port of the node", ArgsManager::ALLOW_ANY | ArgsManager::NETWORK_ONLY, OptionsCategory::OPTIONS);
    args.AddArg("-rpccookiefile=<file>", "Location of the auth cookie", ArgsManager::ALLOW_ANY, OptionsCategory::OPTIONS);
    args.AddArg("-rpcuser=<user>", "User name, if the node does not use a cookie", ArgsManager::ALLOW_ANY, OptionsCategory::OPTIONS);
    args.AddArg("-rpcpassword=<password>", "Password, if the node does not use a cookie", ArgsManager::ALLOW_ANY | ArgsManager::SENSITIVE, OptionsCategory::OPTIONS);
}

std::string HashRate(double rate)
{
    return rate >= 10'000 ? strprintf("%.1f kH/s", rate / 1000) : strprintf("%.0f H/s", rate);
}

int Run()
{
    if (!Params().GetConsensus().pow_randomx) throw std::runtime_error("this network does not use RandomX. Use -testnet4 for the Vigilum testnet");
    std::string address{gArgs.GetArg("-address", "")};
    if (address.empty()) {
        std::cout << "Your Vigilum address for the rewards: " << std::flush;
        std::getline(std::cin, address);
        address = util::TrimString(address);
    }
    std::string error;
    const CTxDestination destination{DecodeDestination(address, error)};
    if (!IsValidDestination(destination)) throw std::runtime_error("this is not an address of this network: " + address + (error.empty() ? "" : " (" + error + ")"));
    const CScript script{GetScriptForDestination(destination)};
    if (!script.IsPayToWitnessScriptHash()) throw std::runtime_error("this is not a Vigilum address: " + address);

    const int cores{std::max(1, static_cast<int>(std::thread::hardware_concurrency()))};
    const int64_t threads{gArgs.GetIntArg("-threads", std::max(1, cores / 2))};
    if (threads < 1 || threads > 1024) throw std::runtime_error("-threads must be between 1 and 1024");
    const uint64_t wanted{static_cast<uint64_t>(std::max<int64_t>(0, gArgs.GetIntArg("-blocks", 0)))};
#ifdef WIN32
    SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS);
#else
    if (nice(10) == -1) { /* not important */ }
#endif

    Say(strprintf("Vigilum miner %s. Vigilum has not been audited.", FormatFullVersion()));
    Say(strprintf("Rewards go to %s", address));
    Say(strprintf("Using %d of %d threads. Press Ctrl+C to stop.", threads, cores));
    Miner miner{static_cast<size_t>(threads), gArgs.GetBoolArg("-light", false)};
    std::string tip, last_error;
    int height{0};
    auto refreshed{Clock::now()}, reported{Clock::now()};
    uint64_t hashes{0};
    while (!g_stop && (wanted == 0 || miner.m_found < wanted)) {
        try {
            const std::string best{Call("getbestblockhash", Array()).get_str()};
            if (best != tip || Clock::now() - refreshed > 5s) {
                UniValue rules{UniValue::VOBJ};
                rules.pushKV("rules", Array({"segwit"}));
                const auto job{MakeJob(Call("getblocktemplate", Array({rules})), script, threads)};
                miner.SetJob(job);
                if (best != tip) Say(strprintf("Working on block %d, with %d payments", job->height, job->blocks[0].vtx.size() - 1));
                tip = best;
                height = job->height;
                refreshed = Clock::now();
            }
            if (!last_error.empty()) Say("The node answers again");
            last_error.clear();
        } catch (const std::bad_alloc&) {
            throw;
        } catch (const std::exception& e) {
            // Work on an old block is useless.
            miner.Pause();
            tip.clear();
            if (last_error != e.what()) Say(strprintf("Waiting: %s", e.what()));
            last_error = e.what();
            for (int i{0}; i < 10 && !g_stop; ++i) std::this_thread::sleep_for(200ms);
        }
        if (Clock::now() - reported > 15s && last_error.empty()) {
            const double seconds{std::chrono::duration<double>(Clock::now() - reported).count()};
            const uint64_t now{miner.m_hashes};
            Say(strprintf("%s, block %d, found %d", HashRate((now - hashes) / seconds), height, miner.m_found));
            hashes = now;
            reported = Clock::now();
        }
        std::this_thread::sleep_for(50ms); // work on an old block is lost
    }
    Say(strprintf("Stopped. Blocks found: %d", miner.m_found));
    return miner.m_refused ? EXIT_FAILURE : EXIT_SUCCESS;
}
} // namespace

MAIN_FUNCTION
{
    SetupEnvironment();
    if (!SetupNetworking()) {
        tfm::format(std::cerr, "Error: Initializing networking failed\n");
        return EXIT_FAILURE;
    }
    try {
        SetupArgs(gArgs);
        std::string error;
        if (!gArgs.ParseParameters(argc, argv, error)) throw std::runtime_error(error);
        if (HelpRequested(gArgs) || gArgs.GetBoolArg("-version", false)) {
            tfm::format(std::cout, "Vigilum miner version %s\n", FormatFullVersion());
            if (HelpRequested(gArgs)) tfm::format(std::cout, "\nUsage: vigilum-miner -testnet4 -address=<address>\n\n%s", gArgs.GetHelpMessage());
            return EXIT_SUCCESS;
        }
        if (!CheckDataDirOption(gArgs)) throw std::runtime_error("the -datadir does not exist");
        if (!gArgs.ReadConfigFiles(error, /*ignore_invalid_keys=*/true)) throw std::runtime_error(error);
        SelectParams(gArgs.GetChainType());
        std::signal(SIGINT, OnSignal);
        std::signal(SIGTERM, OnSignal);
        return Run();
    } catch (const std::exception& e) {
        tfm::format(std::cerr, "Error: %s\n", e.what());
        return EXIT_FAILURE;
    }
}
