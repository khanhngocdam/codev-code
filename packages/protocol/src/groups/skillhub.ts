import { Location } from "@opencode-ai/schema/location"
import { SkillHub } from "@opencode-ai/schema/skill-hub"
import { SkillStack } from "@opencode-ai/schema/skill-stack"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/unstable/httpapi"
import { LocationQuery, locationQueryOpenApi } from "./location"

// The server reaches schema types only through protocol, so the wire shapes
// this group speaks are re-exported here for its handler.
export { SkillHub, SkillStack }

// Fork-only: CoDev SkillHub Skill Stack routes. All hub HTTP happens in the
// server so both the TUI (which can only reach the hub through the SDK) and
// the desktop app share one implementation, and so an install lands on the
// host that actually runs the agent.

// One error shape with a machine-readable code: the clients key their UI off
// it (`already-installed` drives an overwrite offer, `network` the
// hub-unreachable state, `auth` a sign-in prompt) and a bare message would
// force them to parse English.
export class SkillHubError extends Schema.TaggedErrorClass<SkillHubError>()(
  "SkillHubError",
  { code: SkillStack.ErrorCode, message: Schema.String },
  { httpApiStatus: 400 },
) {}

const BrowseQuery = Schema.Struct({
  ...LocationQuery.fields,
  search: Schema.optional(Schema.String),
  page: Schema.optional(Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  // The hub clamps to 1-50; refusing above that here saves a round trip.
  limit: Schema.optional(
    Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(50)),
  ),
}).annotate({ identifier: "SkillStack.BrowseQuery" })

const SkillBrowseQuery = Schema.Struct({
  ...BrowseQuery.fields,
  sort: Schema.optional(SkillHub.Sort),
  domain: Schema.optional(SkillHub.Domain),
}).annotate({ identifier: "SkillHub.BrowseQuery" })

const root = "/api/skillhub/stack"
const skillRoot = "/api/skillhub/skill"

export const SkillHubGroup = HttpApiGroup.make("server.skillhub")
  .add(
    HttpApiEndpoint.get("skillhub.stack.list", root, {
      query: BrowseQuery,
      success: Location.response(SkillStack.BrowseResult),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.skillhub.stack.list",
          summary: "List Skill Stacks",
          description: "Browse the public Skill Stacks on the CoDev SkillHub.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("skillhub.stack.prepare", `${root}/:slug/prepare`, {
      params: { slug: Schema.String },
      query: LocationQuery,
      payload: SkillStack.PrepareInput,
      success: Location.response(SkillStack.Prepared),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.skillhub.stack.prepare",
          summary: "Prepare a Skill Stack install",
          description:
            "Download and plan a Skill Stack against the location without writing anything. Returns the skills it holds, which are already installed, and a stagingID to install with.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("skillhub.stack.install", `${root}/install`, {
      query: LocationQuery,
      payload: SkillStack.InstallInput,
      success: Location.response(SkillStack.Outcome),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.skillhub.stack.install",
          summary: "Install a prepared Skill Stack",
          description:
            "Install every skill from a prepared staging, skipping or overwriting the ones already installed.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.delete("skillhub.stack.discard", `${root}/staging/:stagingID`, {
      params: { stagingID: Schema.String },
      query: LocationQuery,
      success: HttpApiSchema.NoContent,
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.skillhub.stack.discard",
          summary: "Discard a prepared Skill Stack",
          description: "Drop a staging without installing it.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("skillhub.skill.list", skillRoot, {
      query: SkillBrowseQuery,
      success: Location.response(SkillHub.BrowseResult),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.skillhub.skill.list",
          summary: "List skills",
          description: "Browse the public skills on the CoDev SkillHub.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("skillhub.skill.get", `${skillRoot}/:idOrName`, {
      params: { idOrName: Schema.String },
      query: LocationQuery,
      success: Location.response(SkillHub.Detail),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.skillhub.skill.get",
          summary: "Get a skill",
          description: "A skill's full detail by id or name, with its text files inlined.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("skillhub.skill.install", `${skillRoot}/:id/install`, {
      params: { id: Schema.String },
      query: LocationQuery,
      payload: SkillHub.InstallInput,
      success: Location.response(SkillHub.InstallOutcome),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.skillhub.skill.install",
          summary: "Install a skill",
          description:
            "Download and install one skill into the location's project (or globally). Refuses an existing install with `already-installed` unless force is set.",
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({ title: "skillhub", description: "CoDev SkillHub routes: skills and Skill Stacks." }),
  )
