import { MultiModalDijkstra } from "@/core/routing/MultiModalDijkstra";
import {
  TransitGraphBuilder,
  type GraphEdge,
} from "@/core/routing/TransitGraphBuilder";

// TransitGraphBuilder keeps one edge per node pair, so parallel edges need
// their own list.
class ParallelEdgeGraph extends TransitGraphBuilder {
  private list: GraphEdge[] = [];

  addEdge(edge: GraphEdge): void {
    this.list.push(edge);
  }

  getOutgoingEdges(nodeId: string): GraphEdge[] {
    return this.list.filter((e) => e.fromId === nodeId);
  }
}

function edge(
  fromId: string,
  toId: string,
  mode: GraphEdge["mode"],
  durationSeconds: number,
  cost: number,
): GraphEdge {
  return { fromId, toId, mode, distanceMeters: 100, durationSeconds, cost };
}

function buildGraph(
  edges: GraphEdge[],
  graph: TransitGraphBuilder = new TransitGraphBuilder(),
): TransitGraphBuilder {
  for (const id of new Set(edges.flatMap((e) => [e.fromId, e.toId]))) {
    graph.addNode({ id, type: "road_intersection", latitude: 0, longitude: 0 });
  }
  edges.forEach((e) => graph.addEdge(e));
  return graph;
}

describe("MultiModalDijkstra route totals", () => {
  it("reports the edge's own duration and cost", () => {
    const graph = buildGraph([edge("a", "b", "transit", 600, 2)]);

    const route = new MultiModalDijkstra(graph, 1.0, 0.5).findOptimalRoute("a", "b");

    expect(route).toEqual({
      path: ["a", "b"],
      totalDurationSeconds: 600,
      totalCost: 2,
      modes: ["transit"],
    });
  });

  it("adds up every leg of the chosen path", () => {
    const graph = buildGraph([
      edge("a", "b", "walking", 120, 0),
      edge("b", "c", "transit", 600, 2.5),
      edge("c", "d", "micro-mobility", 180, 1.25),
    ]);

    const route = new MultiModalDijkstra(graph).findOptimalRoute("a", "d");

    expect(route?.totalDurationSeconds).toBe(900);
    expect(route?.totalCost).toBe(3.75);
    expect(route?.modes).toEqual(["walking", "transit", "micro-mobility"]);
  });

  it.each([
    [0, 0.5],
    [1, 0],
    [0, 0],
  ])("stays finite with weights %p and %p", (timeWeight, costWeight) => {
    const graph = buildGraph([edge("a", "b", "transit", 600, 2)]);

    const route = new MultiModalDijkstra(graph, timeWeight, costWeight).findOptimalRoute("a", "b");

    expect(route?.totalDurationSeconds).toBe(600);
    expect(route?.totalCost).toBe(2);
  });

  const walk = edge("a", "b", "walking", 1200, 0);
  const bus = edge("a", "b", "transit", 300, 2);

  it.each([
    ["listed first", [bus, walk]],
    ["listed last", [walk, bus]],
  ])("uses the winning parallel edge when it is %s", (_label, edges) => {
    const graph = buildGraph(edges, new ParallelEdgeGraph());

    const route = new MultiModalDijkstra(graph, 1.0, 0.5).findOptimalRoute("a", "b");

    expect(route).toMatchObject({
      totalDurationSeconds: 300,
      totalCost: 2,
      modes: ["transit"],
    });
  });

  it("still picks the parallel edge by weighted score", () => {
    const graph = buildGraph([bus, walk], new ParallelEdgeGraph());

    const route = new MultiModalDijkstra(graph, 1.0, 20).findOptimalRoute("a", "b");

    expect(route).toMatchObject({
      totalDurationSeconds: 1200,
      totalCost: 0,
      modes: ["walking"],
    });
  });

  it("counts invalid or negative durations and costs as zero", () => {
    const graph = buildGraph([
      edge("a", "b", "walking", NaN, -4),
      edge("b", "c", "transit", -30, Infinity),
      edge("c", "d", "transit", 60, 1),
    ]);

    const route = new MultiModalDijkstra(graph).findOptimalRoute("a", "d");

    expect(route?.totalDurationSeconds).toBe(60);
    expect(route?.totalCost).toBe(1);
  });

  it("returns an empty free route when start equals end, even with zero weights", () => {
    const graph = buildGraph([edge("a", "b", "transit", 600, 2)]);

    const route = new MultiModalDijkstra(graph, 0, 0).findOptimalRoute("a", "a");

    expect(route).toEqual({
      path: ["a"],
      totalDurationSeconds: 0,
      totalCost: 0,
      modes: [],
    });
  });

  it("returns null when the end node cannot be reached", () => {
    const graph = buildGraph([edge("a", "b", "transit", 600, 2)]);
    const dijkstra = new MultiModalDijkstra(graph);

    expect(dijkstra.findOptimalRoute("b", "a")).toBeNull();
    expect(dijkstra.findOptimalRoute("a", "missing")).toBeNull();
  });
});
