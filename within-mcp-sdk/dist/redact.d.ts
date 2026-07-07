export interface RedactionOptions {
    maxFieldBytes: number;
    maxEventBytes: number;
    redactKeys?: string[];
}
export declare function redactValue(value: unknown, options: RedactionOptions): unknown;
