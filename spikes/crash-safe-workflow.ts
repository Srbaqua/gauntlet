import { writeFileSync, readFileSync, renameSync } from "node:fs";
import { defineWorkflow, inputStep, toolStep, outputStep, AgentWorkflowRunner, OmegaRuntime, ToolRegistry, ProviderRegistry, tool } from "@omega/core";

const dir = "./runs/crash-safe";
const checkpointFile = join(dir, "checkpoint.json");

// ... (abbreviated for the shell implementation)
