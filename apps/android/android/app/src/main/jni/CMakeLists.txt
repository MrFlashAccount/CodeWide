cmake_minimum_required(VERSION 3.13)
project(appmodules)

include(${REACT_ANDROID_DIR}/cmake-utils/ReactNative-application.cmake)

add_library(codewide_performance SHARED
  performance/HermesHeapSnapshot.cpp
  performance/NativeAllocatorPurge.cpp
)

target_link_libraries(codewide_performance
  jsi
  log
)

# Register the measurable Markdown components alongside the default autolinked components.
target_compile_definitions(appmodules PRIVATE
  REACT_NATIVE_APP_COMPONENT_DESCRIPTORS_HEADER="markdown/MarkdownDescriptors.h"
  REACT_NATIVE_APP_COMPONENT_REGISTRATION=registerMarkdownComponents
)
target_sources(appmodules PRIVATE markdown/ListDescriptor.cpp markdown/TableDescriptor.cpp)
