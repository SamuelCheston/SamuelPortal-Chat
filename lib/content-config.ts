import rawConfig from "@/content/config/projects.json";

export type ContentProject = {
  name: string;
  displayName: string;
  repository: string;
  aliases: string[];
  ecosystems: string[];
};

export type ContentEcosystem = {
  id: string;
  section: string;
  pattern: string;
  projects: string[];
  required: string[];
};

export type EcosystemRoute = {
  pattern: RegExp;
  section: string;
  projects: string[];
  required?: string[];
};

const config = rawConfig as {
  version: number;
  sourceLanguage: string;
  projects: ContentProject[];
  ecosystems: ContentEcosystem[];
};

export const contentConfigVersion = config.version;
export const contentSourceLanguage = config.sourceLanguage;
export const contentProjects = config.projects;
export const contentEcosystems = config.ecosystems;

const projectsByName = new Map(config.projects.map((project) => [project.name, project]));

export function findContentProject(name: string): ContentProject | undefined {
  return projectsByName.get(name);
}

export function projectDisplayName(name: string): string {
  return projectsByName.get(name)?.displayName || name;
}

export const ecosystemRoutes: EcosystemRoute[] = config.ecosystems.map((ecosystem) => ({
  pattern: new RegExp(ecosystem.pattern, "i"),
  section: ecosystem.section,
  projects: ecosystem.projects,
  required: ecosystem.required.map(projectDisplayName),
}));

export function validateContentConfig(): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  const ecosystemIds = new Set(config.ecosystems.map((ecosystem) => ecosystem.id));

  for (const project of config.projects) {
    if (names.has(project.name)) problems.push(`duplicate project: ${project.name}`);
    names.add(project.name);
    if (!/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(project.repository)) {
      problems.push(`invalid repository URL: ${project.name}`);
    }
    for (const ecosystem of project.ecosystems) {
      if (!ecosystemIds.has(ecosystem)) problems.push(`unknown ecosystem on ${project.name}: ${ecosystem}`);
    }
  }

  for (const ecosystem of config.ecosystems) {
    if (!ecosystem.section) problems.push(`missing section: ${ecosystem.id}`);
    try {
      new RegExp(ecosystem.pattern, "i");
    } catch {
      problems.push(`invalid pattern: ${ecosystem.id}`);
    }
    for (const project of [...ecosystem.projects, ...ecosystem.required]) {
      if (!names.has(project)) problems.push(`unknown project in ${ecosystem.id}: ${project}`);
    }
    for (const project of ecosystem.projects) {
      const entry = projectsByName.get(project);
      if (entry && !entry.ecosystems.includes(ecosystem.id)) {
        problems.push(`membership mismatch: ${ecosystem.id} -> ${project}`);
      }
    }
  }

  return problems;
}
