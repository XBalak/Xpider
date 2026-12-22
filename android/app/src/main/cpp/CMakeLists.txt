cmake_minimum_required(VERSION 3.18)

set(UNRAR_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../third_party/unrar")
set(UNRAR_BRIDGE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../third_party/unrar_bridge")

# Official OBJECTS + LIB_OBJ list from third_party/unrar/makefile (library mode)
set(UNRAR_SOURCES
  ${UNRAR_DIR}/rar.cpp
  ${UNRAR_DIR}/strlist.cpp
  ${UNRAR_DIR}/strfn.cpp
  ${UNRAR_DIR}/pathfn.cpp
  ${UNRAR_DIR}/smallfn.cpp
  ${UNRAR_DIR}/global.cpp
  ${UNRAR_DIR}/file.cpp
  ${UNRAR_DIR}/filefn.cpp
  ${UNRAR_DIR}/filcreat.cpp
  ${UNRAR_DIR}/archive.cpp
  ${UNRAR_DIR}/arcread.cpp
  ${UNRAR_DIR}/unicode.cpp
  ${UNRAR_DIR}/system.cpp
  ${UNRAR_DIR}/crypt.cpp
  ${UNRAR_DIR}/crc.cpp
  ${UNRAR_DIR}/rawread.cpp
  ${UNRAR_DIR}/encname.cpp
  ${UNRAR_DIR}/resource.cpp
  ${UNRAR_DIR}/match.cpp
  ${UNRAR_DIR}/timefn.cpp
  ${UNRAR_DIR}/rdwrfn.cpp
  ${UNRAR_DIR}/consio.cpp
  ${UNRAR_DIR}/options.cpp
  ${UNRAR_DIR}/errhnd.cpp
  ${UNRAR_DIR}/rarvm.cpp
  ${UNRAR_DIR}/secpassword.cpp
  ${UNRAR_DIR}/rijndael.cpp
  ${UNRAR_DIR}/getbits.cpp
  ${UNRAR_DIR}/sha1.cpp
  ${UNRAR_DIR}/sha256.cpp
  ${UNRAR_DIR}/blake2s.cpp
  ${UNRAR_DIR}/hash.cpp
  ${UNRAR_DIR}/extinfo.cpp
  ${UNRAR_DIR}/extract.cpp
  ${UNRAR_DIR}/volume.cpp
  ${UNRAR_DIR}/list.cpp
  ${UNRAR_DIR}/find.cpp
  ${UNRAR_DIR}/unpack.cpp
  ${UNRAR_DIR}/headers.cpp
  ${UNRAR_DIR}/threadpool.cpp
  ${UNRAR_DIR}/rs16.cpp
  ${UNRAR_DIR}/cmddata.cpp
  ${UNRAR_DIR}/ui.cpp
  ${UNRAR_DIR}/largepage.cpp
  ${UNRAR_DIR}/filestr.cpp
  ${UNRAR_DIR}/scantree.cpp
  ${UNRAR_DIR}/dll.cpp
  ${UNRAR_DIR}/qopen.cpp
)

add_library(xpider_unrar SHARED
  ${UNRAR_SOURCES}
  ${UNRAR_BRIDGE_DIR}/xpider_unrar_bridge.cpp
  ${CMAKE_CURRENT_SOURCE_DIR}/unrar_jni.cpp
)

target_include_directories(xpider_unrar PRIVATE
  ${UNRAR_DIR}
  ${UNRAR_BRIDGE_DIR}
)

target_compile_definitions(xpider_unrar PRIVATE
  RARDLL
  _UNIX
  UNIX_TIME_NS
  _FILE_OFFSET_BITS=64
  _LARGEFILE_SOURCE
)

target_compile_options(xpider_unrar PRIVATE
  -O2
  -std=c++14
  -fexceptions
  -Wno-logical-op-parentheses
  -Wno-switch
  -Wno-dangling-else
  -Wno-deprecated-declarations
  -Wno-macro-redefined
  -Wno-unused-function
  -Wno-unused-variable
  -Wno-sign-compare
)

target_link_options(xpider_unrar PRIVATE
  -Wl,-z,max-page-size=16384
)

find_library(log-lib log)
target_link_libraries(xpider_unrar
  ${log-lib}
)
