const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// zustand's ESM build (selected via package "exports") uses Vite-style
// `import.meta.env`, which is invalid in the Expo Web bundle (loaded as a
// classic <script>, not a module) and crashes the page with
// "Cannot use 'import.meta' outside a module".
//
// Resolve zustand without package-exports so Metro uses its CommonJS `main`
// (./index.js), which has no `import.meta`. Scoped to zustand only so other
// packages keep their normal (exports-based) resolution.
const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'zustand' || moduleName.startsWith('zustand/')) {
    return context.resolveRequest(
      { ...context, unstable_enablePackageExports: false },
      moduleName,
      platform
    );
  }
  return (defaultResolveRequest ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
