#include "MarkdownDescriptors.h"
#include <fbjni/fbjni.h>
#include <limits>
#include <react/jni/WritableNativeMap.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>
#include <react/renderer/core/conversions.h>
#include <react/utils/ContextContainer.h>

namespace facebook::react {
namespace {
using namespace facebook::jni;
inline constexpr char tableName[] = "CodeWideMeasuredMarkdownTable";

struct TableState {
  Size size{};
  folly::dynamic geometry{folly::dynamic::object()};
  Props::Shared measuredProps;

  TableState() = default;
  TableState(const TableState &previous, folly::dynamic)
      : TableState(previous) {}
  folly::dynamic getDynamic() const { return geometry; }
};

class TableNode final
    : public ConcreteViewShadowNode<tableName, ViewProps, ViewEventEmitter,
                                    TableState> {
public:
  using ConcreteViewShadowNode::ConcreteViewShadowNode;

  void applyMeasuredSize(Size size) {
    const auto &style = yogaNode_.style();
    if (style.dimension(yoga::Dimension::Width) !=
            yoga::StyleSizeLength::points(size.width) ||
        style.dimension(yoga::Dimension::Height) !=
            yoga::StyleSizeLength::points(size.height)) {
      setSize(size);
    }
  }
};

class TableDescriptor final : public ConcreteComponentDescriptor<TableNode> {
public:
  using ConcreteComponentDescriptor::ConcreteComponentDescriptor;

protected:
  void adopt(ShadowNode &shadowNode) const override {
    ConcreteComponentDescriptor::adopt(shadowNode);
    auto &table = static_cast<TableNode &>(shadowNode);
    const auto *model = table.getConcreteProps().rawProps.get_ptr("model");
    if (model == nullptr || model->isNull())
      return;
    const auto &old = table.getStateData();
    const auto &previous = old.measuredProps;
    const auto *oldModel =
        previous ? previous->rawProps.get_ptr("model") : nullptr;
    if (previous != table.getProps() &&
        (oldModel == nullptr || *oldModel != *model)) {
      // The horizontal viewport already allocated the exact table width.
      // Publish the row boundaries and Yoga size in the same commit, before any
      // views are mounted.
      const float width = static_cast<float>(model->at("width").asDouble());
      auto input = ReadableNativeMap::newObjectCxxArgs(*model);
      auto output = WritableNativeMap::newObjectCxxArgs();
      const auto &ui =
          getContextContainer()->at<global_ref<jobject>>("FabricUIManager");
      static const auto measure =
          findClassStatic("com/facebook/react/fabric/FabricUIManager")
              ->getMethod<jlong(jint, jstring, ReadableMap::javaobject,
                                ReadableMap::javaobject,
                                ReadableMap::javaobject, jfloat, jfloat, jfloat,
                                jfloat)>("measure");
      auto packed = measure(
          ui, table.getSurfaceId(), make_jstring(tableName).get(),
          reinterpret_cast<ReadableMap::javaobject>(output.get()),
          reinterpret_cast<ReadableMap::javaobject>(input.get()), nullptr,
          width, width, 0, std::numeric_limits<float>::infinity());
      TableState next;
      next.size = yogaMeassureToSize(packed);
      next.geometry = output->cthis()->consume();
      // A stopped surface can decline measurement while its tree is being torn
      // down.
      if (!next.geometry.count("bottoms"))
        return;
      next.measuredProps = table.getProps();
      table.setStateData(std::move(next));
    }
    table.applyMeasuredSize(table.getStateData().size);
  }
};
} // namespace

void registerMarkdownTable(
    std::shared_ptr<const ComponentDescriptorProviderRegistry> registry) {
  registry->add(concreteComponentDescriptorProvider<TableDescriptor>());
}
} // namespace facebook::react
