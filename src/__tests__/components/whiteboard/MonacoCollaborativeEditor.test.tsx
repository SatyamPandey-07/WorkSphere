import React from "react";
import { render, act } from "@testing-library/react";

const mockBindingDestroy = jest.fn();
const mockProviderDisconnect = jest.fn();
const mockProviderDestroy = jest.fn();
const mockProviderOn = jest.fn();
const mockAwarenessOff = jest.fn();
const mockAwarenessOn = jest.fn();
const mockAwarenessSetLocalStateField = jest.fn();
const mockAwarenessGetStates = jest.fn(() => new Map());
const mockSnapshotStart = jest.fn();
const mockSnapshotDestroy = jest.fn().mockResolvedValue(undefined);

jest.mock(
  "@monaco-editor/react",
  () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mockReact = require("react");
    return {
      __esModule: true,
      default: ({
        onMount,
      }: {
        onMount?: (editor: unknown, monaco: unknown) => void;
      }) => {
        mockReact.useEffect(() => {
          onMount?.(
            {
              getModel: () => ({ id: "mock-model" }),
            },
            {},
          );
        }, [onMount]);
        return mockReact.createElement("div", {
          "data-testid": "mock-monaco-editor",
        });
      },
    };
  },
  { virtual: true },
);

jest.mock(
  "y-monaco",
  () => ({
    MonacoBinding: jest.fn().mockImplementation(() => ({
      destroy: mockBindingDestroy,
    })),
  }),
  { virtual: true },
);

jest.mock("y-partykit/provider", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    awareness: {
      setLocalStateField: mockAwarenessSetLocalStateField,
      getStates: mockAwarenessGetStates,
      on: mockAwarenessOn,
      off: mockAwarenessOff,
    },
    on: mockProviderOn,
    disconnect: mockProviderDisconnect,
    destroy: mockProviderDestroy,
  })),
}));

jest.mock("@/lib/crdt/snapshotManager", () => ({
  SnapshotManager: jest.fn().mockImplementation(() => ({
    start: mockSnapshotStart,
    destroy: mockSnapshotDestroy,
  })),
  createHttpSnapshotStorage: jest.fn(() => ({})),
}));

import * as Y from "yjs";
import { MonacoCollaborativeEditor } from "@/components/whiteboard/MonacoCollaborativeEditor";

describe("MonacoCollaborativeEditor cleanup", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("disposes MonacoBinding strictly before provider.destroy on unmount", () => {
    const docDestroySpy = jest.spyOn(Y.Doc.prototype, "destroy");

    try {
      const { unmount } = render(
        <MonacoCollaborativeEditor
          roomId="room-cleanup-test"
          user={{ name: "Alice", color: "#3b82f6" }}
        />,
      );

      expect(document.head.querySelectorAll("style").length).toBeGreaterThan(0);

      act(() => {
        unmount();
      });

      expect(mockAwarenessOff).toHaveBeenCalledWith(
        "change",
        expect.any(Function),
      );
      expect(mockBindingDestroy).toHaveBeenCalledTimes(1);
      expect(mockProviderDisconnect).toHaveBeenCalledTimes(1);
      expect(mockProviderDestroy).toHaveBeenCalledTimes(1);
      expect(mockSnapshotDestroy).toHaveBeenCalledTimes(1);
      expect(docDestroySpy).toHaveBeenCalledTimes(1);
      expect(document.head.querySelectorAll("style")).toHaveLength(0);

      const bindingOrder = mockBindingDestroy.mock.invocationCallOrder[0];
      const disconnectOrder = mockProviderDisconnect.mock.invocationCallOrder[0];
      const destroyOrder = mockProviderDestroy.mock.invocationCallOrder[0];
      const docDestroyOrder = docDestroySpy.mock.invocationCallOrder[0];

      expect(bindingOrder).toBeLessThan(disconnectOrder);
      expect(disconnectOrder).toBeLessThan(destroyOrder);
      expect(destroyOrder).toBeLessThan(docDestroyOrder);
    } finally {
      docDestroySpy.mockRestore();
    }
  });
});
