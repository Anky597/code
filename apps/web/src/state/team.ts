import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

/** Read-only, thread-scoped view of the durable lead/executor/reviewer workflow. */
export const teamEnvironment = {
  workflow: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:team:workflow",
    tag: WS_METHODS.teamGetWorkflow,
    staleTimeMs: 2_000,
  }),
  runDetail: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:team:run-detail",
    tag: WS_METHODS.teamGetRunDetail,
    staleTimeMs: 1_000,
  }),
  create: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:team:create-workflow",
    tag: WS_METHODS.teamCreateWorkflow,
  }),
  approvePlan: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:team:approve-plan",
    tag: WS_METHODS.teamApprovePlan,
  }),
  messageRun: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:team:message-run",
    tag: WS_METHODS.teamMessageRun,
  }),
  pause: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:team:pause",
    tag: WS_METHODS.teamPauseWorkflow,
  }),
  resume: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:team:resume",
    tag: WS_METHODS.teamResumeWorkflow,
  }),
  cancel: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:team:cancel",
    tag: WS_METHODS.teamCancelWorkflow,
  }),
  interruptRun: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:team:interrupt-run",
    tag: WS_METHODS.teamInterruptRun,
  }),
  respondRunApproval: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:team:respond-run-approval",
    tag: WS_METHODS.teamRespondRunApproval,
  }),
  respondRunUserInput: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:team:respond-run-user-input",
    tag: WS_METHODS.teamRespondRunUserInput,
  }),
  retryWorkItem: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:team:retry-work-item",
    tag: WS_METHODS.teamRetryWorkItem,
  }),
};
