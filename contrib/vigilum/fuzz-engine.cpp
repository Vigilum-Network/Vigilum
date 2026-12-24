// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// A small coverage-guided fuzzing engine for GCC, for systems without Clang and libFuzzer.
// See doc/vigilum/02-testen.md. Usage: FUZZ=<target> fuzz <corpus directory> <seconds> [seed]
//
// The program under test is compiled with -fsanitize-coverage=trace-pc,trace-cmp. Inputs that reach new
// code are kept and changed further. Values that the program compares its input with are tried as input.

#include <algorithm>
#include <chrono>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <random>
#include <string>
#include <unistd.h>
#include <vector>

extern "C" int LLVMFuzzerInitialize(int* argc, char*** argv) __attribute__((weak));
extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size);
extern "C" void __sanitizer_set_death_callback(void (*callback)()) __attribute__((weak));

namespace {
constexpr size_t MAP{1 << 18};
constexpr size_t MAX_INPUT{1 << 16};
constexpr unsigned MAX_SECONDS_PER_INPUT{60};
alignas(64) uint8_t g_hits[MAP];
uint8_t g_seen[MAP]; // bit for every bucket of hits that was seen
thread_local uint32_t g_previous{0};

struct Compared {
    uint64_t a, b;
    uint8_t size;
};
constexpr size_t COMPARED{4096};
Compared g_compared[COMPARED];
size_t g_compared_count{0};

std::vector<uint8_t> g_input;
char g_crash_file[4096];

void Save()
{
    if (FILE* file{std::fopen(g_crash_file, "wb")}) {
        std::fwrite(g_input.data(), 1, g_input.size(), file);
        std::fclose(file);
    }
    std::fprintf(stderr, "CRASH: input of %zu bytes saved as %s\n", g_input.size(), g_crash_file);
}

void OnSignal(int signal)
{
    std::fprintf(stderr, "signal %d%s\n", signal, signal == SIGALRM ? " (input is too slow)" : "");
    Save();
    std::_Exit(77);
}

void AddCompared(uint64_t a, uint64_t b, uint8_t size)
{
    if (a != b) g_compared[g_compared_count++ % COMPARED] = {a, b, size};
}

uint8_t Bucket(uint8_t hits)
{
    if (hits <= 3) return 1 << (hits - 1);
    if (hits <= 7) return 1 << 3;
    if (hits <= 15) return 1 << 4;
    if (hits <= 31) return 1 << 5;
    if (hits <= 127) return 1 << 6;
    return 1 << 7;
}

//! Run the current input. Returns the number of new buckets.
int Run()
{
    std::memset(g_hits, 0, MAP);
    g_previous = 0;
    alarm(MAX_SECONDS_PER_INPUT);
    // A copy of the exact size, so that AddressSanitizer notices reads past the end.
    uint8_t* copy{new uint8_t[g_input.size()]};
    std::copy(g_input.begin(), g_input.end(), copy);
    LLVMFuzzerTestOneInput(copy, g_input.size());
    delete[] copy;
    alarm(0);
    int fresh{0};
    for (size_t i{0}; i < MAP; i += 8) {
        uint64_t word;
        std::memcpy(&word, g_hits + i, 8);
        if (word == 0) continue;
        for (size_t j{i}; j < i + 8; ++j) {
            if (g_hits[j] == 0) continue;
            const uint8_t bucket{Bucket(g_hits[j])};
            if (!(g_seen[j] & bucket)) {
                g_seen[j] |= bucket;
                ++fresh;
            }
        }
    }
    return fresh;
}

class Mutator
{
    std::mt19937_64 m_rng;

public:
    explicit Mutator(uint64_t seed) : m_rng{seed} {}
    size_t Rand(size_t limit) { return limit ? m_rng() % limit : 0; }

    void PutValue(std::vector<uint8_t>& data, uint64_t value, size_t size, bool insert)
    {
        uint8_t bytes[8];
        for (size_t i{0}; i < size; ++i) bytes[i] = value >> (8 * i);
        if (Rand(3) == 0) std::reverse(bytes, bytes + size);
        const size_t pos{Rand(data.size() + 1)};
        if (insert || pos + size > data.size()) {
            data.insert(data.begin() + pos, bytes, bytes + size);
        } else {
            std::copy(bytes, bytes + size, data.begin() + pos);
        }
    }

    void Mutate(std::vector<uint8_t>& data, const std::vector<std::vector<uint8_t>>& corpus)
    {
        static constexpr uint64_t SPECIAL[]{0, 1, 0x7f, 0x80, 0xff, 0x7fff, 0x8000, 0xffff, 0x7fffffff, 0x80000000, 0xffffffff, 0x7fffffffffffffff, 0x8000000000000000, ~uint64_t{0}, 5'400'000'000'000'000};
        switch (Rand(11)) {
        case 0:
            if (!data.empty()) data[Rand(data.size())] ^= 1 << Rand(8);
            break;
        case 1:
            if (!data.empty()) data[Rand(data.size())] = m_rng();
            break;
        case 2:
            if (!data.empty()) data[Rand(data.size())] += Rand(33) - 16;
            break;
        case 3: { // remove a part
            if (data.empty()) break;
            const size_t pos{Rand(data.size())}, size{1 + Rand(std::min<size_t>(data.size() - pos, 1 + Rand(64)))};
            data.erase(data.begin() + pos, data.begin() + std::min(pos + size, data.size()));
            break;
        }
        case 4: { // add random bytes
            std::vector<uint8_t> bytes(1 + Rand(Rand(8) ? 16 : 4096));
            for (uint8_t& byte : bytes) byte = m_rng();
            data.insert(data.begin() + Rand(data.size() + 1), bytes.begin(), bytes.end());
            break;
        }
        case 5: { // repeat a part
            if (data.empty()) break;
            const size_t pos{Rand(data.size())}, size{1 + Rand(std::min<size_t>(data.size() - pos, 256))};
            const std::vector<uint8_t> part(data.begin() + pos, data.begin() + std::min(pos + size, data.size()));
            data.insert(data.begin() + Rand(data.size() + 1), part.begin(), part.end());
            break;
        }
        case 6: { // join with another input
            const auto& other{corpus[Rand(corpus.size())]};
            if (other.empty()) break;
            const size_t from{Rand(other.size())};
            data.resize(Rand(data.size() + 1));
            data.insert(data.end(), other.begin() + from, other.end());
            break;
        }
        case 7:
            PutValue(data, SPECIAL[Rand(std::size(SPECIAL))], size_t{1} << Rand(4), Rand(2));
            break;
        default: { // values from comparisons
            if (g_compared_count == 0) break;
            const Compared& compared{g_compared[Rand(std::min(g_compared_count, COMPARED))]};
            uint64_t from{compared.a}, to{compared.b};
            if (Rand(2)) std::swap(from, to);
            to += Rand(4) == 0 ? Rand(3) - 1 : 0;
            uint8_t needle[8], value[8];
            for (size_t i{0}; i < 8; ++i) {
                needle[i] = from >> (8 * i);
                value[i] = to >> (8 * i);
            }
            if (Rand(3) == 0) {
                std::reverse(needle, needle + compared.size);
                std::reverse(value, value + compared.size);
            }
            const size_t start{Rand(data.size() + 1)};
            auto it{std::search(data.begin() + start, data.end(), needle, needle + compared.size)};
            if (it == data.end()) it = std::search(data.begin(), data.end(), needle, needle + compared.size);
            if (it != data.end()) {
                std::copy(value, value + compared.size, it);
            } else {
                PutValue(data, to, compared.size, Rand(2));
            }
        }
        }
        if (data.size() > MAX_INPUT) data.resize(MAX_INPUT);
    }
};
} // namespace

extern "C" {
void __sanitizer_cov_trace_pc()
{
    const uintptr_t pc{reinterpret_cast<uintptr_t>(__builtin_return_address(0))};
    const uint32_t here{static_cast<uint32_t>((pc * 0x9E3779B97F4A7C15ULL) >> 46)};
    uint8_t& hits{g_hits[(here ^ g_previous) & (MAP - 1)]};
    if (hits != 255) ++hits;
    g_previous = here >> 1;
}
void __sanitizer_cov_trace_cmp1(uint8_t a, uint8_t b) { AddCompared(a, b, 1); }
void __sanitizer_cov_trace_cmp2(uint16_t a, uint16_t b) { AddCompared(a, b, 2); }
void __sanitizer_cov_trace_cmp4(uint32_t a, uint32_t b) { AddCompared(a, b, 4); }
void __sanitizer_cov_trace_cmp8(uint64_t a, uint64_t b) { AddCompared(a, b, 8); }
void __sanitizer_cov_trace_const_cmp1(uint8_t a, uint8_t b) { AddCompared(a, b, 1); }
void __sanitizer_cov_trace_const_cmp2(uint16_t a, uint16_t b) { AddCompared(a, b, 2); }
void __sanitizer_cov_trace_const_cmp4(uint32_t a, uint32_t b) { AddCompared(a, b, 4); }
void __sanitizer_cov_trace_const_cmp8(uint64_t a, uint64_t b) { AddCompared(a, b, 8); }
void __sanitizer_cov_trace_cmpf(float, float) {}
void __sanitizer_cov_trace_cmpd(double, double) {}
void __sanitizer_cov_trace_switch(uint64_t value, uint64_t* cases)
{
    const uint64_t count{std::min<uint64_t>(cases[0], 32)};
    const uint8_t size = cases[1] <= 8 ? 1 : cases[1] <= 16 ? 2 : cases[1] <= 32 ? 4 : 8;
    for (uint64_t i{0}; i < count; ++i) AddCompared(value, cases[2 + i], size);
}
}

int main(int argc, char** argv)
{
    namespace fs = std::filesystem;
    if (argc < 2) {
        std::fprintf(stderr, "Usage: FUZZ=<target> %s <corpus directory> <seconds> [seed], or %s <file> to repeat one input\n", argv[0], argv[0]);
        return 1;
    }
    const std::string path{argv[1]};
    const int seconds{argc > 2 ? std::atoi(argv[2]) : 0};
    std::snprintf(g_crash_file, sizeof(g_crash_file), "%s.crash-%d", path.c_str(), static_cast<int>(getpid()));
    for (const int signal : {SIGABRT, SIGALRM, SIGSEGV, SIGILL, SIGFPE, SIGBUS, SIGTRAP}) std::signal(signal, OnSignal);
    if (__sanitizer_set_death_callback) __sanitizer_set_death_callback(Save);

    int no_args{1};
    if (LLVMFuzzerInitialize) LLVMFuzzerInitialize(&no_args, &argv);
    const auto read{[](const fs::path& file) {
        std::ifstream stream{file, std::ios::binary};
        return std::vector<uint8_t>{std::istreambuf_iterator<char>{stream}, {}};
    }};
    if (!fs::is_directory(path) && seconds == 0) {
        g_input = read(path);
        Run();
        std::puts("OK");
        return 0;
    }

    fs::create_directories(path);
    std::vector<std::vector<uint8_t>> corpus;
    size_t coverage{0};
    g_input.clear();
    coverage += Run();
    corpus.push_back(g_input);
    for (const auto& file : fs::directory_iterator{path}) {
        g_input = read(file);
        if (g_input.size() > MAX_INPUT) g_input.resize(MAX_INPUT);
        coverage += Run();
        corpus.push_back(g_input);
    }
    Mutator mutator{argc > 3 ? std::strtoull(argv[3], nullptr, 10) : 1};
    const auto start{std::chrono::steady_clock::now()};
    const auto elapsed{[&] { return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count(); }};
    uint64_t runs{0}, kept{0};
    while (elapsed() < seconds) {
        // Prefer inputs that were found lately.
        const size_t pick{mutator.Rand(3) ? corpus.size() - 1 - mutator.Rand(std::min<size_t>(corpus.size(), 32)) : mutator.Rand(corpus.size())};
        g_input = corpus[pick];
        for (size_t i{0}, count{size_t{1} << mutator.Rand(6)}; i < count; ++i) mutator.Mutate(g_input, corpus);
        ++runs;
        if (const int fresh{Run()}) {
            coverage += fresh;
            corpus.push_back(g_input);
            std::ofstream{path + "/" + std::to_string(getpid()) + "-" + std::to_string(kept++), std::ios::binary}.write(reinterpret_cast<const char*>(g_input.data()), g_input.size());
        }
    }
    std::printf("runs %lu, corpus %zu, coverage %zu\n", static_cast<unsigned long>(runs), corpus.size(), coverage);
    std::fflush(stdout);
    std::_Exit(0);
}
