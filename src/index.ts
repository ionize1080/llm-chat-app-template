import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import worker, { researchServices } from "./worker.mjs";
import { runResearchWorkflow } from "./research-runner.mjs";

type ResearchRun = { id: string; generation: number };
export class DeepResearchWorkflow extends WorkflowEntrypoint<Env, ResearchRun> {
  async run(event: WorkflowEvent<ResearchRun>, step: WorkflowStep) {
    await runResearchWorkflow(this.env,event,step,researchServices);
  }
}
export default worker satisfies ExportedHandler<Env>;
