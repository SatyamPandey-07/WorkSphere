import {
    SemanticSearchClient,
    isAbortError,
} from '@/lib/search/semanticSearchClient';

describe('SemanticSearchClient (Silent AbortError Handling on Rapid Typing)', () => {
    test('isAbortError accurately identifies DOMException and Error AbortError instances', () => {
        expect(isAbortError(new DOMException('The operation was aborted.', 'AbortError'))).toBe(
            true
        );

        const customAbort = new Error('Aborted');
        customAbort.name = 'AbortError';
        expect(isAbortError(customAbort)).toBe(true);

        expect(isAbortError(new TypeError('Failed to fetch'))).toBe(false);
        expect(isAbortError(null)).toBe(false);
    });

    test('cancels superseded keystroke requests silently without firing onError or console.error', async () => {
        const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
        const onErrorMock = jest.fn();
        const onResultsMock = jest.fn();

        const fetchMock = jest.fn(
            (_url: string, init?: RequestInit) =>
                new Promise<Response>((resolve, reject) => {
                    const signal = init?.signal;
                    if (signal?.aborted) {
                        reject(new DOMException('The user aborted a request.', 'AbortError'));
                        return;
                    }

                    signal?.addEventListener('abort', () => {
                        reject(new DOMException('The user aborted a request.', 'AbortError'));
                    });

                    const parsedBody = JSON.parse(String(init?.body)) as { query: string };
                    if (parsedBody.query === 'quiet cafe with power outlets') {
                        setTimeout(() => {
                            resolve(
                                new Response(
                                    JSON.stringify({
                                        results: [
                                            {
                                                id: 'venue-bavdhan-01',
                                                name: 'Third Wave Coffee Roasters',
                                                similarityScore: 0.94,
                                            },
                                        ],
                                    }),
                                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                                )
                            );
                        }, 10);
                    }
                })
        );

        const client = new SemanticSearchClient({
            fetchFn: fetchMock as unknown as typeof fetch,
            onResults: onResultsMock,
            onError: onErrorMock,
        });

        // Rapidly type three consecutive queries before earlier fetches settle
        const p1 = client.search('quiet');
        const p2 = client.search('quiet cafe');
        const p3 = client.search('quiet cafe with power outlets');

        const [res1, res2, res3] = await Promise.all([p1, p2, p3]);

        expect(res1).toEqual({ results: [], aborted: true });
        expect(res2).toEqual({ results: [], aborted: true });
        expect(res3.aborted).toBe(false);
        expect(res3.results).toHaveLength(1);
        expect(res3.results[0].name).toBe('Third Wave Coffee Roasters');

        // Zero error banners triggered and zero console.error noise emitted
        expect(onErrorMock).not.toHaveBeenCalled();
        expect(consoleErrorSpy).not.toHaveBeenCalled();
        expect(onResultsMock).toHaveBeenCalledTimes(1);
        expect(onResultsMock).toHaveBeenCalledWith(
            res3.results,
            'quiet cafe with power outlets'
        );

        consoleErrorSpy.mockRestore();
    });

    test('surfaces genuine non-abort network errors to onError callback', async () => {
        const onErrorMock = jest.fn();
        const fetchMock = jest
            .fn()
            .mockRejectedValueOnce(new TypeError('NetworkError when attempting to fetch resource'));

        const client = new SemanticSearchClient({
            fetchFn: fetchMock as unknown as typeof fetch,
            onError: onErrorMock,
        });

        const response = await client.search('quiet cafe');

        expect(response).toEqual({ results: [], aborted: false });
        expect(onErrorMock).toHaveBeenCalledTimes(1);
        expect(onErrorMock.mock.calls[0][0]).toBeInstanceOf(TypeError);
    });
});