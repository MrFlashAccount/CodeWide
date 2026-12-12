// Metro registers bundled TrueType fonts in its asset registry.
declare module "*.ttf" {
  const assetId: number;
  export default assetId;
}
