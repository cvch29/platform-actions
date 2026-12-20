import { SecretConfig, VaultConfig } from "./types";
import { loadConfig } from "./parser";

export function loadConfigs(files: string[]): VaultConfig {
    const configs = files.map(file => loadConfig(file));
    const secrets = new Map<string, SecretConfig>();

    let mergedConfig: VaultConfig = {
        apiVersion: "",
        type: "",
        vault: { path: "" },
        secrets: []
    };

    for (const config of configs) {
        mergedConfig = {
            ...mergedConfig,
            ...config,
            vault: {
                ...mergedConfig.vault,
                ...config.vault
            }
        };

        for (const secret of config.secrets ?? []) {
            secrets.set(secret.env, secret);
        }
    }

    mergedConfig.secrets = Array.from(secrets.values());

    return mergedConfig;
}