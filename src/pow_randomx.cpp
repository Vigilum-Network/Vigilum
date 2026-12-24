// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <pow_randomx.h>

#include <hash.h>
#include <primitives/block.h>
#include <randomx.h>
#include <streams.h>
#include <sync.h>

#include <algorithm>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
struct VmDeleter {
    void operator()(randomx_vm* vm) const { randomx_destroy_vm(vm); }
};
using Vm = std::unique_ptr<randomx_vm, VmDeleter>;

/** The 256 MiB cache of one key, and the virtual machines that use it. */
class KeyContext
{
public:
    const int64_t m_epoch;

    explicit KeyContext(int64_t epoch) : m_epoch{epoch} {}
    KeyContext(const KeyContext&) = delete;
    KeyContext& operator=(const KeyContext&) = delete;
    ~KeyContext()
    {
        WITH_LOCK(m_mutex, m_idle.clear());
        if (m_cache) randomx_release_cache(m_cache);
    }

    uint256 Hash(std::span<const std::byte> input)
    {
        std::call_once(m_once, [this] { Init(); });
        Vm vm{Acquire()};
        uint256 result;
        randomx_calculate_hash(vm.get(), input.data(), input.size(), result.data());
        LOCK(m_mutex);
        m_idle.push_back(std::move(vm));
        return result;
    }

private:
    randomx_flags m_flags{RANDOMX_FLAG_DEFAULT};
    randomx_cache* m_cache{nullptr};
    std::once_flag m_once;
    Mutex m_mutex;
    std::vector<Vm> m_idle GUARDED_BY(m_mutex);

    void Init()
    {
        // SECURE: memory with generated code is never writable and executable at the same time.
        const randomx_flags fast{randomx_get_flags() | RANDOMX_FLAG_V2 | RANDOMX_FLAG_SECURE};
        const randomx_flags without_jit{static_cast<randomx_flags>(fast & ~(RANDOMX_FLAG_JIT | RANDOMX_FLAG_SECURE))};
        const uint256 key{GetRandomXKey(m_epoch)};
        for (const randomx_flags flags : {fast, without_jit}) {
            // Some systems do not allow generated code. The interpreter gives the same hashes, slower.
            m_flags = flags;
            m_cache = randomx_alloc_cache(m_flags);
            if (!m_cache) continue;
            randomx_init_cache(m_cache, key.data(), key.size());
            if (Vm vm{randomx_create_vm(m_flags, m_cache, nullptr)}) return;
            randomx_release_cache(m_cache);
            m_cache = nullptr;
        }
        throw std::runtime_error("RandomX: not enough memory (256 MiB needed)");
    }

    Vm Acquire()
    {
        {
            LOCK(m_mutex);
            if (!m_idle.empty()) {
                Vm vm{std::move(m_idle.back())};
                m_idle.pop_back();
                return vm;
            }
        }
        Vm vm{randomx_create_vm(m_flags, m_cache, nullptr)};
        if (!vm) throw std::runtime_error("RandomX: not enough memory for a virtual machine");
        return vm;
    }
};

std::shared_ptr<KeyContext> GetKeyContext(int64_t epoch)
{
    static Mutex mutex;
    static std::vector<std::shared_ptr<KeyContext>> contexts GUARDED_BY(mutex); // most recently used first
    LOCK(mutex);
    const auto it{std::ranges::find_if(contexts, [&](const auto& c) { return c->m_epoch == epoch; })};
    if (it != contexts.end()) {
        std::rotate(contexts.begin(), it, it + 1);
    } else {
        if (contexts.size() == 2) contexts.pop_back(); // free its memory before using more
        contexts.insert(contexts.begin(), std::make_shared<KeyContext>(epoch));
    }
    return contexts.front();
}
} // namespace

int64_t GetRandomXEpoch(const CBlockHeader& header)
{
    return header.GetBlockTime() / RANDOMX_KEY_SECONDS;
}

uint256 GetRandomXKey(int64_t epoch)
{
    return (HashWriter{} << std::string{"Vigilum RandomX key"} << epoch).GetSHA256();
}

uint256 GetRandomXHash(const CBlockHeader& header)
{
    DataStream stream;
    stream << header;
    return GetKeyContext(GetRandomXEpoch(header))->Hash(stream);
}
