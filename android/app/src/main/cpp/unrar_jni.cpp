#include <jni.h>

#include <cstdint>
#include <string>
#include <vector>

#include "xpider_unrar_bridge.hpp"

namespace {

std::string jbyteArrayToStd(JNIEnv* env, jbyteArray arr) {
  if (arr == nullptr) {
    return "";
  }
  const jsize len = env->GetArrayLength(arr);
  if (len <= 0) {
    return "";
  }
  std::string out(static_cast<size_t>(len), '\0');
  env->GetByteArrayRegion(arr, 0, len, reinterpret_cast<jbyte*>(&out[0]));
  return out;
}

jbyteArray stdToJbyteArray(JNIEnv* env, const std::string& value) {
  const jsize len = static_cast<jsize>(value.size());
  jbyteArray arr = env->NewByteArray(len);
  if (arr == nullptr) {
    return nullptr;
  }
  if (len > 0) {
    env->SetByteArrayRegion(
        arr,
        0,
        len,
        reinterpret_cast<const jbyte*>(value.data()));
  }
  return arr;
}

void throwIoException(JNIEnv* env, const std::string& message) {
  jclass ioCls = env->FindClass("java/io/IOException");
  if (ioCls != nullptr) {
    env->ThrowNew(ioCls, message.c_str());
  }
}

} // namespace

extern "C" JNIEXPORT jobjectArray JNICALL
Java_com_xpider_XpiderArchiveModule_nativeListRarEntriesBytes(
    JNIEnv* env,
    jclass /* clazz */,
    jbyteArray archivePathBytes) {
  std::string path = jbyteArrayToStd(env, archivePathBytes);
  std::vector<std::string> entries;
  std::string error;

  if (!xpider_unrar::listEntries(path, entries, error)) {
    throwIoException(env, error);
    return nullptr;
  }

  jclass byteArrayClass = env->FindClass("[B");
  if (byteArrayClass == nullptr) {
    return nullptr;
  }
  jobjectArray array =
      env->NewObjectArray(static_cast<jsize>(entries.size()), byteArrayClass, nullptr);
  if (array == nullptr) {
    return nullptr;
  }
  for (size_t i = 0; i < entries.size(); ++i) {
    jbyteArray jEntry = stdToJbyteArray(env, entries[i]);
    if (jEntry == nullptr) {
      return nullptr;
    }
    env->SetObjectArrayElement(array, static_cast<jsize>(i), jEntry);
    env->DeleteLocalRef(jEntry);
  }
  return array;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_xpider_XpiderArchiveModule_nativeExtractRarEntryToFileBytes(
    JNIEnv* env,
    jclass /* clazz */,
    jbyteArray archivePathBytes,
    jbyteArray entryNameBytes,
    jbyteArray destPathBytes,
    jlong maxBytes) {
  std::string path = jbyteArrayToStd(env, archivePathBytes);
  std::string target = jbyteArrayToStd(env, entryNameBytes);
  std::string dest = jbyteArrayToStd(env, destPathBytes);
  std::string error;

  const uint64_t cap = maxBytes > 0 ? static_cast<uint64_t>(maxBytes) : 0ULL;
  if (!xpider_unrar::extractEntryToFile(path, target, dest, cap, error)) {
    throwIoException(env, error);
    return JNI_FALSE;
  }
  return JNI_TRUE;
}
