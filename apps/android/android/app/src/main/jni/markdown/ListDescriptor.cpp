#include "MarkdownDescriptors.h"
#include <fbjni/fbjni.h>
#include <react/jni/ReadableNativeMap.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>
#include <react/renderer/core/LayoutConstraints.h>
#include <react/renderer/core/conversions.h>
#include <react/utils/ContextContainer.h>

namespace facebook::react {
using namespace facebook::jni;
inline constexpr char listName[] = "CodeWideRichMarkdownList";

class MarkdownListNode final : public ConcreteViewShadowNode<listName> {
 public:
  using ConcreteViewShadowNode::ConcreteViewShadowNode;
  MarkdownListNode(const ShadowNode& source, const ShadowNodeFragment& fragment)
      : ConcreteViewShadowNode(source, fragment) {
    if (getProps() != source.getProps()) dirtyLayout();
  }

  static ShadowNodeTraits BaseTraits() {
    auto traits = ConcreteViewShadowNode::BaseTraits();
    traits.set(ShadowNodeTraits::Trait::LeafYogaNode);
    traits.set(ShadowNodeTraits::Trait::MeasurableYogaNode);
    return traits;
  }

  Size measureContent(const LayoutContext&, const LayoutConstraints& bounds) const override {
    const auto& props = getConcreteProps().rawProps;
    const auto* model = props.get_ptr("model");
    if (model == nullptr || model->isNull()) return {};
    const auto& ui = getComponentDescriptor().getContextContainer()
        ->at<global_ref<jobject>>("FabricUIManager");
    static auto measure = findClassStatic("com/facebook/react/fabric/FabricUIManager")
        ->getMethod<jlong(jint, jstring, ReadableMap::javaobject, ReadableMap::javaobject,
                         ReadableMap::javaobject, jfloat, jfloat, jfloat, jfloat)>("measure");
    auto data = ReadableNativeMap::newObjectCxxArgs(*model);
    auto result = measure(ui, getSurfaceId(), make_jstring(listName).get(), nullptr,
        reinterpret_cast<ReadableMap::javaobject>(data.get()), nullptr, bounds.minimumSize.width,
        bounds.maximumSize.width, bounds.minimumSize.height, bounds.maximumSize.height);
    return yogaMeassureToSize(result);
  }
};

void registerMarkdownComponents(std::shared_ptr<const ComponentDescriptorProviderRegistry> registry) {
  registry->add(concreteComponentDescriptorProvider<ConcreteComponentDescriptor<MarkdownListNode>>());
  registerMarkdownTable(registry);
}
} // namespace facebook::react
