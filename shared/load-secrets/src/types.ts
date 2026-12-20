export interface SecretOutput {
    type?: "text" | "file";
    filename?: string;
    quoted?: boolean;
    decoding?: "base64";
}

export interface SecretConfig {
    env: string;
    key: string;
    output?: SecretOutput;
}

export interface VaultConfig {
    apiVersion: string;
    type: string;
    vault: {
        path: string;
    };
    secrets: SecretConfig[];
}