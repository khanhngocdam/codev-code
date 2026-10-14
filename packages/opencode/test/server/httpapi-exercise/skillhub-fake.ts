import { setHubTransport, zipDirectory } from "@codev/skillhub"
import fs from "fs"
import path from "path"
import { exerciseGlobalRoot } from "./environment"

// Fork: a stand-in for the CoDev SkillHub so the v2.skillhub.* scenarios
// exercise the real handler end to end without touching the network. The
// package routes every hub request through one injectable transport, so
// nothing here is a mock — the handler downloads, parses, plans, and installs
// exactly as it would against the live hub. Anything else the transport is
// asked for is a bug in the scenario, and 404s loudly.

export const FAKE_STACK_SLUG = "httpapi-stack"
export const FAKE_STACK_SKILLS = ["alpha-skill", "beta-skill"] as const
export const FAKE_SKILL_ID = "00000000-0000-4000-8000-00000000abcd"
export const FAKE_SKILL_NAME = "solo-skill"

const skill = {
  id: FAKE_SKILL_ID,
  name: FAKE_SKILL_NAME,
  provider: "exerciser",
  description: "Fixture skill for the HttpApi exerciser",
  version: "1.0.0",
  publishedAt: "2026-01-01T00:00:00.000Z",
  downloadCount: 0,
  stars: 0,
  totalRatings: 0,
  // Nulls on purpose: the live hub sends unset columns this way, and the
  // server's strict response schema once refused a whole page over one.
  targetRole: null,
  author: { username: "exerciser", name: null, avatar: null },
  metadata: { tags: ["fixture"], category: null, domain: null, publisher: null },
  runtimes: [{ name: "Python", color: null }],
}

const skillListing = {
  success: true,
  data: [skill],
  pagination: { page: 1, limit: 24, total: 1, totalPages: 1 },
}

const skillDetail = {
  success: true,
  data: { ...skill, slug: FAKE_SKILL_NAME, files: [{ filePath: "SKILL.md", content: `# ${FAKE_SKILL_NAME}\n` }] },
}

const stackListing = {
  success: true,
  data: [
    {
      id: "ns-httpapi",
      slug: FAKE_STACK_SLUG,
      name: "HttpApi Stack",
      description: "Fixture stack for the HttpApi exerciser",
      owner: { username: "exerciser", firstName: null, lastName: null, avatarUrl: null },
      memberCount: 1,
      skillCount: FAKE_STACK_SKILLS.length,
      updatedAt: "2026-01-01T00:00:00.000Z",
      skills: FAKE_STACK_SKILLS.map((name, index) => ({
        id: `skill-${index}`,
        name,
        description: `${name} description`,
        version: "1.0.0",
        stars: 0,
        downloadCount: 0,
      })),
    },
  ],
  pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
  stats: { totalStacks: 1 },
}

// Built once, lazily, in the exact layouts the hub serves: a stack is one root
// folder named after the slug with one folder per skill; a single skill is
// one root folder named after the skill.
const bundles = new Map<string, Promise<Buffer>>()
function bundle(kind: "stack" | "skill"): Promise<Buffer> {
  const existing = bundles.get(kind)
  if (existing) return existing
  const built = (async () => {
    const dir = path.join(exerciseGlobalRoot, `skillhub-fixture-${kind}`)
    const names = kind === "stack" ? FAKE_STACK_SKILLS.map((name) => path.join(dir, name)) : [dir]
    for (const skillDir of names) {
      fs.mkdirSync(skillDir, { recursive: true })
      fs.writeFileSync(path.join(skillDir, "SKILL.md"), `---\nname: ${path.basename(skillDir)}\n---\n# skill\n`)
    }
    return (await zipDirectory(dir, kind === "stack" ? FAKE_STACK_SLUG : FAKE_SKILL_NAME)).buffer
  })()
  bundles.set(kind, built)
  return built
}

export function installFakeSkillHub() {
  const transport = async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
    const zip = async (kind: "stack" | "skill") =>
      new Response(new Uint8Array(await bundle(kind)), { headers: { "Content-Type": "application/zip" } })
    if (url.pathname.endsWith("/api/v1/explore/namespaces")) return Response.json(stackListing)
    if (url.pathname.endsWith(`/api/v1/namespaces/${FAKE_STACK_SLUG}/download-all`)) return zip("stack")
    if (url.pathname.endsWith("/api/v1/hub/skills")) return Response.json(skillListing)
    if (url.pathname.endsWith(`/api/v1/skills/${FAKE_SKILL_ID}/download`)) return zip("skill")
    if (url.pathname.endsWith(`/api/v1/skills/${FAKE_SKILL_ID}`)) return Response.json(skillDetail)
    return new Response(`fake skillhub: unexpected request ${url.pathname}`, { status: 404 })
  }
  // Bun's `typeof fetch` also carries a `preconnect` hint the package never
  // calls; the desktop's Electron transport has no such member either.
  setHubTransport(transport as typeof fetch)
}
