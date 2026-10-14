declare global {
  const CODEV_VERSION: string
  const CODEV_CHANNEL: string
}

export const InstallationVersion = typeof CODEV_VERSION === "string" ? CODEV_VERSION : "local"
export const InstallationChannel = typeof CODEV_CHANNEL === "string" ? CODEV_CHANNEL : "local"
export const InstallationLocal = InstallationChannel === "local"
