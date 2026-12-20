import * as core from "@actions/core";
import * as fs from "fs";

import { loadConfigs } from "./config-loader";

async function run() {
    core.info("Starting config loader action...");

    const environment = core.getInput("environment");
    core.info(`Environment: ${environment}`);

    const configFiles = core
        .getInput("config-files")
        .split("\n")
        .map(x => x.trim())
        .filter(Boolean);

    core.info(`Config files: ${configFiles.join(", ")}`);

    const variables = loadConfigs(configFiles, environment);

    core.info(`Loaded ${Object.keys(variables).length} variables.`);

    for (const [key, config] of Object.entries(variables)) {
        const value = String(config.value);

        // core.info(
        //     `Writing variable '${key}' (quoted=${config.quoted}, length=${value.length})`
        // );

        if (config.quoted) {
            fs.appendFileSync(
                process.env.GITHUB_ENV!,
                `${key}="${value}"\n`
            );
        } else {
            fs.appendFileSync(
                process.env.GITHUB_ENV!,
                `${key}=${value}\n`
            );
        }
    }

    // core.info("Finished writing variables to GITHUB_ENV.");
}

run().catch(error => {
    core.error(`Action failed: ${error.message}`);
    if (error.stack) {
        core.error(error.stack);
    }
    core.setFailed(error.message);
});