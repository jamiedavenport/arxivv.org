declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import("../src/index.ts");
  }
  interface Env extends EdgeEnvBindings {}
}

type EdgeEnvBindings = import("@arxivv/infra/env").EdgeEnv;

declare module "*.html?raw" {
  const content: string;
  export default content;
}

declare module "*.xml?raw" {
  const content: string;
  export default content;
}
