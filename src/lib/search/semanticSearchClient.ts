export interface SemanticVenueResult {
    id: string;
    name: string;
    address?: string | null;
    similarityScore: number;
    wifiSpeedMbps?: number | null;
    noiseDb?: number | null;
}

export interface SemanticSearchResponse {
    results: SemanticVenueResult[];
    aborted: boolean;
}

export interface SemanticSearchClientOptions {
    endpoint?: string;
    fetchFn?: typeof fetch;
    onResults?: (results: SemanticVenueResult[], query: string) => void;
    onError?: (error: Error, query: string) => void;
    onLoadingChange?: (isLoading: boolean) => void;
}

/**
 * Checks whether an unknown thrown value represents an intentional request cancellation
 * (`DOMException: AbortError`, `Error` with `name === 'AbortError'`, or custom abort reason).
 */
export function isAbortError(error: unknown): boolean {
    if (!error) {
        return false;
    }

    if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
        return error.name === 'AbortError';
    }

    if (typeof error === 'object') {
        const record = error as { name?: unknown; code?: unknown };
        if (record.name === 'AbortError' || record.code === 'ABORT_ERR') {
            return true;
        }
    }

    return false;
}

/**
 * Stateless helper to execute a single semantic venue search request while silently
 * swallowing intentional `AbortError` cancellations without logging or throwing.
 */
export async function fetchSemanticVenues(
    query: string,
    options: {
        signal?: AbortSignal;
        endpoint?: string;
        fetchFn?: typeof fetch;
        limit?: number;
    } = {}
): Promise<SemanticSearchResponse> {
    const trimmed = query.trim();
    if (!trimmed) {
        return { results: [], aborted: false };
    }

    const endpoint = options.endpoint ?? '/api/search/semantic';
    const fetchFn = options.fetchFn ?? fetch;

    try {
        const response = await fetchFn(endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
            body: JSON.stringify({
                query: trimmed,
                limit: options.limit ?? 15,
            }),
            signal: options.signal,
        });

        if (options.signal?.aborted) {
            return { results: [], aborted: true };
        }

        if (!response.ok) {
            throw new Error(`Semantic venue search failed with HTTP ${response.status}`);
        }

        const data = (await response.json()) as { results?: SemanticVenueResult[] };
        return {
            results: Array.isArray(data.results) ? data.results : [],
            aborted: false,
        };
    } catch (error: unknown) {
        if (options.signal?.aborted || isAbortError(error)) {
            return { results: [], aborted: true };
        }
        throw error;
    }
}

/**
 * Stateful search client for the semantic venue search bar.
 * Automatically aborts superseded in-flight requests on rapid typing and suppresses
 * `AbortError` exceptions so neither console errors nor transient UI error banners fire.
 */
export class SemanticSearchClient {
    private readonly endpoint: string;
    private readonly fetchFn: typeof fetch;
    private readonly onResults?: (results: SemanticVenueResult[], query: string) => void;
    private readonly onError?: (error: Error, query: string) => void;
    private readonly onLoadingChange?: (isLoading: boolean) => void;

    private activeController: AbortController | null = null;
    private requestGeneration = 0;

    constructor(options: SemanticSearchClientOptions = {}) {
        this.endpoint = options.endpoint ?? '/api/search/semantic';
        this.fetchFn = options.fetchFn ?? fetch;
        this.onResults = options.onResults;
        this.onError = options.onError;
        this.onLoadingChange = options.onLoadingChange;
    }

    public cancelInFlight(): void {
        if (this.activeController) {
            this.activeController.abort();
            this.activeController = null;
        }
    }

    /**
     * Executes a semantic search query, aborting any previous in-flight request.
     * Intentional `AbortError` rejections return `{ results: [], aborted: true }` silently.
     */
    public async search(query: string): Promise<SemanticSearchResponse> {
        this.cancelInFlight();

        const generation = ++this.requestGeneration;
        const trimmed = query.trim();

        if (!trimmed) {
            this.onLoadingChange?.(false);
            this.onResults?.([], '');
            return { results: [], aborted: false };
        }

        const controller = new AbortController();
        this.activeController = controller;
        this.onLoadingChange?.(true);

        try {
            const response = await fetchSemanticVenues(trimmed, {
                signal: controller.signal,
                endpoint: this.endpoint,
                fetchFn: this.fetchFn,
            });

            if (response.aborted || generation !== this.requestGeneration) {
                return { results: [], aborted: true };
            }

            this.onResults?.(response.results, trimmed);
            return response;
        } catch (error: unknown) {
            // Silently ignore intentionally superseded requests without console noise or error UI
            if (controller.signal.aborted || isAbortError(error)) {
                return { results: [], aborted: true };
            }

            if (generation === this.requestGeneration) {
                const normalizedError =
                    error instanceof Error ? error : new Error('Semantic search request failed');
                this.onError?.(normalizedError, trimmed);
            }

            return { results: [], aborted: false };
        } finally {
            if (generation === this.requestGeneration) {
                this.activeController = null;
                this.onLoadingChange?.(false);
            }
        }
    }

    public destroy(): void {
        this.requestGeneration += 1;
        this.cancelInFlight();
    }
}