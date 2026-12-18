// These exports are imported by Android-only branches. Fail if the web preview enters one.
export function PlatformColor(name) {
  throw new Error(`Unexpected Android color in web preview: ${name}`);
}

export function requireNativeComponent(name) {
  throw new Error(`Unexpected native component in web preview: ${name}`);
}
