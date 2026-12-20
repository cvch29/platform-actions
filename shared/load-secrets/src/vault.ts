import * as https from "https";
import * as http from "http";
import { URL } from "url";

export class VaultClient {
    private token?: string;

    constructor(
        private readonly vaultUrl: string,
        private readonly roleId: string,
        private readonly secretId: string,
        private readonly vaultPrefix: string,
        private readonly skipSslValidation: boolean
    ) {}

    private request<T>(
        method: string,
        endpoint: string,
        body?: unknown,
        headers: Record<string, string> = {}
    ): Promise<T> {
        return new Promise((resolve, reject) => {
            const url = new URL(endpoint, this.vaultUrl);
            const payload = body ? JSON.stringify(body) : undefined;

            // console.log(`[Vault] ${method} ${url.pathname}`);

            const options: https.RequestOptions = {
                hostname: url.hostname,
                port: url.port,
                protocol: url.protocol,
                path: url.pathname + url.search,
                method,
                headers: {
                    "Content-Type": "application/json",
                    ...(payload && {
                        "Content-Length": Buffer.byteLength(payload)
                    }),
                    ...headers
                },
                ...(url.protocol === "https:" && {
                    agent: new https.Agent({
                        rejectUnauthorized: !this.skipSslValidation
                    })
                })
            };

            const client = url.protocol === "https:" ? https : http;

            const req = client.request(options, res => {
                let data = "";

                // console.log(`[Vault] Response status: ${res.statusCode}`);

                res.on("data", chunk => {
                    data += chunk;
                });

                res.on("end", () => {
                    if (!res.statusCode || res.statusCode >= 400) {
                        console.error(`[Vault] Request failed: ${endpoint}`);

                        reject(new Error([
                            "Vault request failed",
                            `Status: ${res.statusCode}`,
                            `Endpoint: ${endpoint}`,
                            data
                        ].join("\n")));

                        return;
                    }

                    // console.log(`[Vault] Request completed: ${method} ${url.pathname}`);

                    resolve(JSON.parse(data));
                });
            });

            req.on("error", error => {
                console.error("[Vault] Network error:", error.message);
                reject(error);
            });

            if (payload) {
                req.write(payload);
            }

            req.end();
        });
    }

    async login(): Promise<string> {
        if (this.token) {
            console.log("[Vault] Using cached token");
            return this.token;
        }

        console.log("[Vault] Authenticating with AppRole...");

        const response = await this.request<{
            auth: {
                client_token: string;
            };
        }>(
            "POST",
            "/v1/auth/approle/login",
            {
                role_id: this.roleId,
                secret_id: this.secretId
            }
        );

        this.token = response.auth.client_token;

        console.log("[Vault] Authentication successful");

        return this.token;
    }

    async read(path: string): Promise<Record<string, string>> {
        const token = await this.login();

        // console.log(`[Vault] Reading secrets from: ${path}`);

        const response = await this.request<any>(
            "GET",
            `/v1/${this.vaultPrefix}/data/${path}`,
            undefined,
            {
                "X-Vault-Token": token
            }
        );

        const secrets = response.data?.data ?? response.data;
        console.log(`[Vault] Secrets loaded`);
        // console.log(`[Vault] Secrets loaded: ${Object.keys(secrets).length}`);

        return secrets;
    }
}