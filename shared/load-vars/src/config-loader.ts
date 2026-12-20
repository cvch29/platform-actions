import { loadConfig } from "./parser";
import { EnvironmentValue, PlatformEnvironmentConfig } from "./types";

export function loadConfigs(files: string[], environment: string): Record<string, EnvironmentValue> {
    const result = new Map<string, EnvironmentValue>();

    for (const file of files) {
        const config = loadConfig(file);

        // Primero carga defaults
        for (const [key, value] of Object.entries(config.defaults ?? {})) {
            result.set(key, value);
        }

        // Luego environment, sobrescribe defaults
        for (const [key, value] of Object.entries(config.environments?.[environment] ?? {})) {
            result.set(key, value);
        }
    }

    return Object.fromEntries(result);
}