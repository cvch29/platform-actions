export interface EnvironmentValue {
    value: string | boolean | number;
    quoted?: boolean;
}

export interface PlatformEnvironmentConfig {
    apiVersion?: string;
    defaults?: Record<string, EnvironmentValue>;
    environments?: Record<string, Record<string, EnvironmentValue>>;
}