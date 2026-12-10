import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Duration, Effect, Layer, Stream } from "effect"
import { App } from "@opencode/core/app"
import { ConfigPluginSource } from "@opencode/core/config/plugin/source"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { Instance } from "@opencode/core/instance"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-services"
import { Plugin } from "@opencode/core/plugin"
import { SdkPlugins } from "@opencode/core/plugin/sdk"
import { Reference } from "@opencode/core/reference"
import { AbsolutePath } from "@opencode/core/schema"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Npm } from "@opencode/util/npm"
import { Bus } from "../../src/bus"
import { Database } from "../../src/database/database"
import { tempGlobalLayer } from "../fixture/global"
import { offlineModels } from "../fixture/models"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { makeLocationServiceMap } from "../fixture/location-service-map"

const unexpected = (pkg: string) =>
  Effect.fail(new Npm.InstallFailedError({ add: [pkg], dir: "", cause: new Error(`Unexpected Npm call: ${pkg}`) }))

const instances = makeGlobalNode({
  service: LocationServiceMap.Service,
  layer: Layer.effect(
    LocationServiceMap.Service,
    Effect.gen(function* () {
      const global = yield* Global.Service
      const map = yield* makeLocationServiceMap(
        (ref: Location.Ref) => Instance.layer(ref, { discovery: false, replacements: bindings }),
        { idleTimeToLive: Duration.infinity },
      )
      const bindings: LayerNode.Replacements = [
        App.node.replace(App.configured({ channel: "dev" })),
        Global.node.replace(Layer.succeed(Global.Service, global)),
        offlineModels,
        ConfigPluginSource.node.replace(
          Layer.succeed(
            ConfigPluginSource.Service,
            ConfigPluginSource.Service.of({ operations: () => Effect.succeed([]), changes: () => Stream.never }),
          ),
        ),
        Npm.node.replace(
          Layer.succeed(
            Npm.Service,
            Npm.Service.of({
              add: unexpected,
              resolve: (name) => Effect.succeed({ directory: "", name }),
              check: () => Effect.succeed(false),
              update: unexpected,
              follows: () => Effect.succeed(false),
              reject: () => Effect.succeed(false),
              which: () => Effect.undefined,
            }),
          ),
        ),
        LocationServiceMap.node.replace(Layer.succeed(LocationServiceMap.Service, map)),
        Instance.node.replace(
          Layer.succeed(Instance.Service, { provide: (session) => Effect.provide(map.get(session.location)) }),
        ),
      ]
      return map
    }),
  ),
  deps: [Global.node],
})

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Global.node, Database.node, Bus.node, SdkPlugins.node, LocationServiceMap.node]),
    [Global.node.replace(tempGlobalLayer), offlineModels, LocationServiceMap.node.replace(instances)],
  ),
)

const references = (directory: string) =>
  Effect.gen(function* () {
    const locations = yield* LocationServiceMap.Service
    return yield* Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      yield* plugins.awaitActivation
      const service = yield* Reference.Service
      const location = yield* Location.Service
      return { list: yield* service.list(), project: location.project.id }
    }).pipe(
      Effect.scoped,
      Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(directory) }))),
    )
  })

describe("HomeMemoryPlugin", () => {
  it.live("gives sessions across projects the same personal workspace", () =>
    Effect.gen(function* () {
      const project = yield* tmpdirScoped()
      const homeResult = yield* references(Global.Path.home)
      const projectResult = yield* references(project.path)
      const homeMemory = homeResult.list.find((reference) => reference.name === "files")
      const projectMemory = projectResult.list.find((reference) => reference.name === "files")
      const directory = homeMemory?.path ?? ""

      expect(directory.endsWith(path.join("data", "files"))).toBe(true)
      expect(projectMemory?.path).toBe(homeMemory?.path)
      expect(homeMemory?.description).toContain(path.join(directory, "memory", "projects"))
      expect(homeMemory?.description).toContain(path.join(directory, "scripts"))
      expect(homeMemory?.description).toContain(path.join("config", "skills", "<name>", "SKILL.md"))

      const folders = yield* Effect.promise(() => fs.readdir(directory))
      expect(folders.toSorted()).toEqual(["docs", "memory", "scripts"])
      const memoryFolders = yield* Effect.promise(() => fs.readdir(path.join(directory, "memory")))
      expect(memoryFolders).toContain("projects")
    }).pipe(Effect.provideService(Flag.Overrides, undefined)),
  )

  it.live("stays off when the flag is off", () =>
    Effect.gen(function* () {
      const project = yield* tmpdirScoped()
      const homeResult = yield* references(Global.Path.home)
      const projectResult = yield* references(project.path)
      expect(homeResult.list.map((reference) => reference.name)).not.toContain("files")
      expect(projectResult.list.map((reference) => reference.name)).not.toContain("files")
    }).pipe(Effect.provideService(Flag.Overrides, "-home_memory")),
  )
  // Graph Memories ships its worker only for Apple Silicon, so off that platform the tool is never offered and
  // this case would assert nothing. `memoryEnabled` only asks whether the binary exists, and the description is
  // written once when a location boots its plugins, so each branch needs a directory nothing has booted yet.
  const graph = process.platform === "darwin" && process.arch === "arm64" ? it.live : it.live.skip
  graph("routes what the agent should remember through the memory tool, not a markdown file", () =>
    Effect.gen(function* () {
      const previous = process.env.OPENCODE_RSH_MEMORY_BINARY
      const installed = yield* tmpdirScoped()
      const missing = yield* tmpdirScoped()
      try {
        process.env.OPENCODE_RSH_MEMORY_BINARY = process.execPath
        const offered = yield* references(installed.path)
        process.env.OPENCODE_RSH_MEMORY_BINARY = path.join(process.execPath, "..", "no-such-memory-worker")
        const absent = yield* references(missing.path)
        const withStore = offered.list.find((reference) => reference.name === "files")?.description ?? ""
        const withoutStore = absent.list.find((reference) => reference.name === "files")?.description ?? ""

        // The workspace keeps the long notes, but a single fact now has a named home the agent can call.
        expect(withStore).toContain("opencode_memory")
        expect(withStore).toContain("do not belong here")
        expect(withoutStore).not.toContain("opencode_memory")
        expect(withoutStore).toContain("what you know about the user and want to remember")
      } finally {
        if (previous === undefined) delete process.env.OPENCODE_RSH_MEMORY_BINARY
        else process.env.OPENCODE_RSH_MEMORY_BINARY = previous
      }
    }).pipe(Effect.provideService(Flag.Overrides, undefined)),
  )
})
