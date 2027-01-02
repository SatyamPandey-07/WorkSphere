/**
 * @jest-environment node
 */
import fs from "fs";
import path from "path";
import * as protobuf from "protobufjs";
import { root } from "@/party/binaryMessageBroker";

// The broker embeds its schema as a string and never reads the .proto file, so
// this test is what keeps the published file from drifting away from it.
describe("proto/telemetry_events.proto", () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), "proto/telemetry_events.proto"),
    "utf8",
  );

  test("parses and matches the schema used by binaryMessageBroker", () => {
    // toJSON covers the package, enum values, message and oneof names, and
    // every field's name, number and type.
    expect(protobuf.parse(source).root.toJSON()).toEqual(root.toJSON());
  });
});
