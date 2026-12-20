import * as core from "@actions/core";
import * as fs from "fs";
import * as path from "path";

import { loadConfigs } from "./config-loader";
import { VaultClient } from "./vault";

async function run() {
    const skipSslValidation = core.getInput("skip-ssl-validation") === "true";
    const outputFile = core.getInput("output-file");
    const inputFile = core.getInput("input-file");

    const configFiles = core.getInput("config-files")
        .split("\n")
        .map(x => x.trim())
        .filter(Boolean);

    const config = loadConfigs(configFiles);

    let vaultSecrets: Record<string, string>;

    if (inputFile) {
        vaultSecrets = JSON.parse(fs.readFileSync(inputFile, "utf8"));
    } else {
        const vaultUrl = core.getInput("vault-url");
        const vaultPrefix = core.getInput("vault-prefix");
        const roleId = core.getInput("role-id");
        const secretId = core.getInput("secret-id");

        if (!vaultUrl || !vaultPrefix || !roleId || !secretId) {
            throw new Error("vault-url, vault-prefix, role-id and secret-id are required when input-file is not provided");
        }

        const vault = new VaultClient(
            vaultUrl,
            roleId,
            secretId,
            vaultPrefix,
            skipSslValidation
        );

        vaultSecrets = await vault.read(config.vault.path);
    }

    if (outputFile) {
        const rawSecrets: Record<string, string> = {};

        for (const secret of config.secrets) {
            const value = vaultSecrets[secret.key];

            if (value === undefined) {
                continue;
            }

            rawSecrets[secret.key] = value;
            core.setSecret(value);
        }

        fs.mkdirSync(path.dirname(outputFile), { recursive: true });
        fs.writeFileSync(outputFile, JSON.stringify(rawSecrets));
    }

    for (const secret of config.secrets) {
        const value = vaultSecrets[secret.key];

        if (value === undefined) {
            // core.warning(`Secret not found: ${secret.key}`);
            continue;
        }

        if (secret.output?.type === "file") {
            const filename = secret.output.filename!;

            fs.mkdirSync(path.dirname(filename), { recursive: true });

            const content = secret.output.decoding === "base64"
                ? Buffer.from(value, "base64")
                : Buffer.from(value);

            fs.writeFileSync(filename, content);
            core.setSecret(filename);

            fs.appendFileSync(
                process.env.GITHUB_ENV!,
                `${secret.env}<<EOF\n${filename}\nEOF\n`
            );

            continue;
        }

        let result = value;

        if (secret.output?.decoding === "base64") {
            result = Buffer.from(value, "base64").toString("utf8");
        }

        if (secret.output?.quoted) {
            result = JSON.stringify(result);
        }

        core.setSecret(result);

        fs.appendFileSync(
            process.env.GITHUB_ENV!,
            `${secret.env}<<EOF\n${result}\nEOF\n`
        );
    }
}

run().catch(error => {
    core.setFailed(error.message);
});