#ifndef XPIDER_UNRAR_BRIDGE_HPP
#define XPIDER_UNRAR_BRIDGE_HPP

#include <cstdint>
#include <string>
#include <vector>

namespace xpider_unrar {

/**
 * Lists regular (non-directory) file entry names inside a RAR4 or RAR5 archive
 * as UTF-8 strings. Returns true on success; populates errorOut on failure.
 */
bool listEntries(
    const std::string& archivePath,
    std::vector<std::string>& entriesOut,
    std::string& errorOut);

/**
 * Extracts a single named entry (exact UTF-8 match returned by listEntries)
 * directly to destPath, enforcing maxBytes to protect against archive bombs.
 * Handles normal and solid RAR4/RAR5 archives without path traversal.
 */
bool extractEntryToFile(
    const std::string& archivePath,
    const std::string& targetEntryUtf8,
    const std::string& destPath,
    uint64_t maxBytes,
    std::string& errorOut);

} // namespace xpider_unrar

#endif // XPIDER_UNRAR_BRIDGE_HPP
