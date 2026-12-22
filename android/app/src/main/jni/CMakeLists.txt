cmake_minimum_required(VERSION 3.18)

# Required React Native appmodules library (core TurboModules like PlatformConstants + autolinking)
project(appmodules)
include(${REACT_ANDROID_DIR}/cmake-utils/ReactNative-application.cmake)

# Build Xpider's lazy-loaded native UnRAR library (libxpider_unrar.so) from ../cpp
# Kept in a separate subdirectory so React Native's *.cpp glob does not treat unrar_jni.cpp as OnLoad.cpp
add_subdirectory(${CMAKE_CURRENT_SOURCE_DIR}/../cpp ${CMAKE_CURRENT_BINARY_DIR}/xpider_unrar)
