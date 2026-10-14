declare namespace Cloudflare {
  type PipelineEnv = import("@arxivv/infra/env").PipelineEnv;
  interface Env extends PipelineEnv {}
  interface GlobalProps {
    mainModule: typeof import("../src/index.ts");
  }
}
