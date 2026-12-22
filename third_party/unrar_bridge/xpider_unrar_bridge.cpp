#include "xpider_unrar_bridge.hpp"

#include <cstdio>
#include <cstring>
#include <cwchar>
#include <memory>

// Official RARLAB UnRAR library header (requires -DRARDLL -D_UNIX)
#include "dll.hpp"

namespace xpider_unrar {

namespace {

void appendUtf8(std::string& out, uint32_t cp) {
  if (cp <= 0x7Fu) {
    out.push_back(static_cast<char>(cp));
  } else if (cp <= 0x7FFu) {
    out.push_back(static_cast<char>(0xC0u | (cp >> 6)));
    out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
  } else if (cp <= 0xFFFFu) {
    out.push_back(static_cast<char>(0xE0u | (cp >> 12)));
    out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
    out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
  } else if (cp <= 0x10FFFFu) {
    out.push_back(static_cast<char>(0xF0u | (cp >> 18)));
    out.push_back(static_cast<char>(0x80u | ((cp >> 12) & 0x3Fu)));
    out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
    out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
  }
}

std::string wideToUtf8(const wchar_t* wide) {
  std::string out;
  if (wide == nullptr) {
    return out;
  }
  for (size_t i = 0; wide[i] != 0; ++i) {
    uint32_t code = static_cast<uint32_t>(wide[i]);
    // Handle surrogate pairs defensively if wchar_t is 16-bit
    if (sizeof(wchar_t) == 2 && code >= 0xD800u && code <= 0xDBFFu && wide[i + 1] != 0) {
      uint32_t low = static_cast<uint32_t>(wide[i + 1]);
      if (low >= 0xDC00u && low <= 0xDFFFu) {
        code = 0x10000u + (((code - 0xD800u) << 10) | (low - 0xDC00u));
        ++i;
      }
    }
    appendUtf8(out, code);
  }
  return out;
}

std::string headerNameUtf8(const RARHeaderDataEx& header) {
  if (header.FileNameW[0] != 0) {
    std::string converted = wideToUtf8(header.FileNameW);
    if (!converted.empty()) {
      return converted;
    }
  }
  return std::string(header.FileName);
}

std::string rarErrorMessage(int code) {
  switch (code) {
    case ERAR_NO_MEMORY:
      return "Not enough memory to decode RAR archive.";
    case ERAR_BAD_DATA:
      return "RAR archive data is corrupted.";
    case ERAR_BAD_ARCHIVE:
      return "File is not a valid RAR archive.";
    case ERAR_UNKNOWN_FORMAT:
      return "Unknown RAR archive format.";
    case ERAR_EOPEN:
      return "Unable to open RAR archive file.";
    case ERAR_EREAD:
      return "Error reading RAR archive.";
    case ERAR_MISSING_PASSWORD:
    case ERAR_BAD_PASSWORD:
      return "This RAR archive is password-protected.";
    case ERAR_LARGE_DICT:
      return "RAR archive dictionary exceeds memory limit.";
    default:
      return "RAR decoder error (code " + std::to_string(code) + ").";
  }
}

struct ExtractContext {
  FILE* file = nullptr;
  uint64_t written = 0;
  uint64_t maxBytes = 0;
  bool overflow = false;
  bool writeError = false;
  bool capturing = false;
};

int CALLBACK extractCallback(UINT msg, LPARAM userData, LPARAM p1, LPARAM p2) {
  if (msg != UCM_PROCESSDATA || userData == 0) {
    return 1;
  }
  auto* ctx = reinterpret_cast<ExtractContext*>(userData);
  if (!ctx->capturing || ctx->file == nullptr) {
    return 1;
  }
  if (p2 <= 0) {
    return 1;
  }
  const uint64_t chunkSize = static_cast<uint64_t>(p2);
  if (ctx->maxBytes > 0 && ctx->written + chunkSize > ctx->maxBytes) {
    ctx->overflow = true;
    return -1;
  }
  const size_t written = std::fwrite(
      reinterpret_cast<const void*>(p1),
      1,
      static_cast<size_t>(chunkSize),
      ctx->file);
  if (written != static_cast<size_t>(chunkSize)) {
    ctx->writeError = true;
    return -1;
  }
  ctx->written += chunkSize;
  return 1;
}

} // namespace

bool listEntries(
    const std::string& archivePath,
    std::vector<std::string>& entriesOut,
    std::string& errorOut) {
  entriesOut.clear();
  if (archivePath.empty()) {
    errorOut = "Archive path is empty.";
    return false;
  }

  std::unique_ptr<RAROpenArchiveDataEx> openData(new RAROpenArchiveDataEx());
  std::memset(openData.get(), 0, sizeof(RAROpenArchiveDataEx));
  std::string pathCopy = archivePath;
  openData->ArcName = &pathCopy[0];
  openData->OpenMode = RAR_OM_LIST;

  HANDLE handle = RAROpenArchiveEx(openData.get());
  if (handle == nullptr || openData->OpenResult != ERAR_SUCCESS) {
    errorOut = rarErrorMessage(static_cast<int>(openData->OpenResult));
    if (handle != nullptr) {
      RARCloseArchive(handle);
    }
    return false;
  }

  std::unique_ptr<RARHeaderDataEx> header(new RARHeaderDataEx());
  int readCode = ERAR_SUCCESS;
  while (true) {
    std::memset(header.get(), 0, sizeof(RARHeaderDataEx));
    readCode = RARReadHeaderEx(handle, header.get());
    if (readCode == ERAR_END_ARCHIVE) {
      break;
    }
    if (readCode != ERAR_SUCCESS) {
      errorOut = rarErrorMessage(readCode);
      RARCloseArchive(handle);
      return false;
    }

    const bool isDirectory = (header->Flags & RHDF_DIRECTORY) != 0;
    if (!isDirectory) {
      std::string name = headerNameUtf8(*header);
      if (!name.empty()) {
        entriesOut.push_back(std::move(name));
      }
    }

    const int skipCode = RARProcessFile(handle, RAR_SKIP, nullptr, nullptr);
    if (skipCode != ERAR_SUCCESS) {
      errorOut = rarErrorMessage(skipCode);
      RARCloseArchive(handle);
      return false;
    }
  }

  RARCloseArchive(handle);
  return true;
}

bool extractEntryToFile(
    const std::string& archivePath,
    const std::string& targetEntryUtf8,
    const std::string& destPath,
    uint64_t maxBytes,
    std::string& errorOut) {
  if (archivePath.empty() || targetEntryUtf8.empty() || destPath.empty()) {
    errorOut = "Invalid extraction parameters.";
    return false;
  }

  ExtractContext ctx;
  ctx.maxBytes = maxBytes;

  std::unique_ptr<RAROpenArchiveDataEx> openData(new RAROpenArchiveDataEx());
  std::memset(openData.get(), 0, sizeof(RAROpenArchiveDataEx));
  std::string pathCopy = archivePath;
  openData->ArcName = &pathCopy[0];
  openData->OpenMode = RAR_OM_EXTRACT;
  openData->Callback = extractCallback;
  openData->UserData = reinterpret_cast<LPARAM>(&ctx);

  HANDLE handle = RAROpenArchiveEx(openData.get());
  if (handle == nullptr || openData->OpenResult != ERAR_SUCCESS) {
    errorOut = rarErrorMessage(static_cast<int>(openData->OpenResult));
    if (handle != nullptr) {
      RARCloseArchive(handle);
    }
    return false;
  }

  std::unique_ptr<RARHeaderDataEx> header(new RARHeaderDataEx());
  bool found = false;

  while (true) {
    std::memset(header.get(), 0, sizeof(RARHeaderDataEx));
    const int readCode = RARReadHeaderEx(handle, header.get());
    if (readCode == ERAR_END_ARCHIVE) {
      break;
    }
    if (readCode != ERAR_SUCCESS) {
      errorOut = rarErrorMessage(readCode);
      RARCloseArchive(handle);
      return false;
    }

    const bool isDirectory = (header->Flags & RHDF_DIRECTORY) != 0;
    const std::string name = headerNameUtf8(*header);

    if (!isDirectory && name == targetEntryUtf8) {
      const uint64_t unpSize =
          (static_cast<uint64_t>(header->UnpSizeHigh) << 32) |
          static_cast<uint64_t>(header->UnpSize);
      if (maxBytes > 0 && unpSize > maxBytes) {
        errorOut = "Archive image exceeds maximum safe size limit.";
        RARCloseArchive(handle);
        return false;
      }

      ctx.file = std::fopen(destPath.c_str(), "wb");
      if (ctx.file == nullptr) {
        errorOut = "Unable to open destination cache file for writing.";
        RARCloseArchive(handle);
        return false;
      }
      ctx.capturing = true;

      const int procCode = RARProcessFile(handle, RAR_TEST, nullptr, nullptr);
      ctx.capturing = false;
      std::fclose(ctx.file);
      ctx.file = nullptr;

      if (ctx.overflow) {
        errorOut = "Archive image exceeds maximum safe size limit.";
        RARCloseArchive(handle);
        return false;
      }
      if (ctx.writeError) {
        errorOut = "Failed writing extracted RAR image to cache.";
        RARCloseArchive(handle);
        return false;
      }
      if (procCode != ERAR_SUCCESS) {
        errorOut = rarErrorMessage(procCode);
        RARCloseArchive(handle);
        return false;
      }
      found = true;
      break;
    }

    // RAR_SKIP advances cleanly through non-solid and solid RAR archives alike
    const int skipCode = RARProcessFile(handle, RAR_SKIP, nullptr, nullptr);
    if (skipCode != ERAR_SUCCESS) {
      errorOut = rarErrorMessage(skipCode);
      RARCloseArchive(handle);
      return false;
    }
  }

  RARCloseArchive(handle);
  if (!found && errorOut.empty()) {
    errorOut = "RAR entry not found: " + targetEntryUtf8;
  }
  return found;
}

} // namespace xpider_unrar
