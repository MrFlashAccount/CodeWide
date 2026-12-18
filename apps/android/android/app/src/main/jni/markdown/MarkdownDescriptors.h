#pragma once
#include <react/renderer/componentregistry/ComponentDescriptorProviderRegistry.h>

namespace facebook::react {
void registerMarkdownTable(
    std::shared_ptr<const ComponentDescriptorProviderRegistry> registry);
void registerMarkdownComponents(
    std::shared_ptr<const ComponentDescriptorProviderRegistry> registry);
} // namespace facebook::react
