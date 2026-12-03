import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";

export type ParentResourceKind = "extension" | "skill" | "prompt" | "theme";
export type ParentResourceScope = "user" | "project" | "temporary";
export type ParentResourceOrigin = "package" | "top-level";

export interface PersonaResourceSelection {
	packages: string[];
	extensions: string[];
	skills: string[];
}

export interface ParentPackageIdentity {
	name: string;
	version?: string;
	root: string;
	source: string;
	scope: ParentResourceScope;
}

export interface ParentResourceEntry {
	kind: ParentResourceKind;
	id: string;
	canonicalId: string;
	path: string;
	enabled: boolean;
	source: string;
	scope: ParentResourceScope;
	origin: ParentResourceOrigin;
	package?: ParentPackageIdentity;
}

export interface ParentResourceCatalog {
	packages: ParentPackageIdentity[];
	extensions: ParentResourceEntry[];
	skills: ParentResourceEntry[];
	packageSkills: ParentResourceEntry[];
	prompts: ParentResourceEntry[];
	themes: ParentResourceEntry[];
	installFailures: ParentInstallFailure[];
}

export interface ParentInstallFailure {
	source: string;
	scope: ParentResourceScope;
	message: string;
	packageName?: string;
}

export interface LiveSkillReference {
	name: string;
	path: string;
}

export interface DiscoverParentResourcesOptions {
	cwd: string;
	agentDir?: string;
	projectTrusted: boolean;
	liveSkills?: LiveSkillReference[];
}

interface ResolvedResourceLike {
	path: string;
	enabled: boolean;
	metadata: {
		source: string;
		scope: ParentResourceScope;
		origin: ParentResourceOrigin;
		packageRoot?: string;
	};
}

interface ResolvedPathsLike {
	extensions: ResolvedResourceLike[];
	skills: ResolvedResourceLike[];
	prompts: ResolvedResourceLike[];
	themes: ResolvedResourceLike[];
	installFailures?: ParentInstallFailure[];
}

interface LoadedSkillLike {
	name: string;
	filePath: string;
}

export interface ParentResourceDiscoveryDependencies {
	resolve(options: DiscoverParentResourcesOptions): Promise<ResolvedPathsLike>;
	loadSkills(options: DiscoverParentResourcesOptions, paths: string[]): LoadedSkillLike[];
}

export interface ResolvedLoadoutResource {
	selector: string;
	kind: ParentResourceKind;
	id: string;
	canonicalId: string;
	path: string;
	scope: ParentResourceScope;
	packageName?: string;
	packageVersion?: string;
}

export interface ResolvedLoadoutPackage {
	name: string;
	version?: string;
	root: string;
	scope: ParentResourceScope;
}

export interface ResolvedParentLoadout {
	selections: PersonaResourceSelection;
	packages: ResolvedLoadoutPackage[];
	extensions: ResolvedLoadoutResource[];
	skills: ResolvedLoadoutResource[];
	prompts: ResolvedLoadoutResource[];
	themes: ResolvedLoadoutResource[];
	projectTrusted: boolean;
}

export interface PackageManifestIdentity {
	name: string;
	version?: string;
	root: string;
}

const LEGACY_SOURCE_PREFIXES = ["npm:", "git:", "http:", "https:", "file:", "ssh:", "builtin:", "git+"];

function configuredPackageName(source: string): string | undefined {
	if (!source.startsWith("npm:")) return undefined;
	const spec = source.slice("npm:".length);
	if (spec.startsWith("@")) {
		const slash = spec.indexOf("/");
		if (slash < 0) return undefined;
		const version = spec.indexOf("@", slash + 1);
		return version < 0 ? spec : spec.slice(0, version);
	}
	const version = spec.indexOf("@");
	return version < 0 ? spec : spec.slice(0, version);
}

export function resourceIdFromPath(path: string): string {
	const normalized = path.replace(/[\\/]+$/, "");
	let name = basename(normalized);
	if (existsSync(path) && statSync(path).isDirectory()) return name;
	const extension = extname(name);
	if (extension) name = name.slice(0, -extension.length);
	return name === "index" ? basename(dirname(normalized)) : name;
}

export function canonicalExtensionId(packageName: string | undefined, extensionId: string): string {
	return packageName ? `${packageName}:${extensionId}` : extensionId;
}

export function validateResourceSelector(value: string, field: "packages" | "extensions" | "skills"): string | undefined {
	const selector = value.trim();
	if (!selector) return `${field} entries must be non-empty strings`;
	if (LEGACY_SOURCE_PREFIXES.some((prefix) => selector.startsWith(prefix))) {
		return `${field} entry '${selector}' must name a parent resource, not a Pi source`;
	}
	if (selector.startsWith("git@") || /^[a-z][a-z\d+.-]*:\/\//i.test(selector)) {
		return `${field} entry '${selector}' must name a parent resource, not a URL`;
	}
	if (
		isAbsolute(selector) ||
		selector.startsWith("./") ||
		selector.startsWith("../") ||
		selector.startsWith("~") ||
		selector.includes("\\") ||
		/^[a-z]:\//i.test(selector)
	) {
		return `${field} entry '${selector}' must name a parent resource, not a filesystem path`;
	}
	const scopedPackage = /^@[^/]+\/[^/:]+$/;
	const scopedExtension = /^@[^/]+\/[^/:]+:[^/]+$/;
	if (selector.includes("/") && !(
		(field === "packages" && scopedPackage.test(selector)) ||
		(field === "extensions" && scopedExtension.test(selector))
	)) {
		return `${field} entry '${selector}' must name a parent resource, not a filesystem path`;
	}
	if (/^(?:@[^/]+\/)?[^:@/]+@[^:]+(?::|$)/.test(selector)) {
		return `${field} entry '${selector}' must not include a version`;
	}
	return undefined;
}

export function findNearestPackageIdentity(path: string, floor?: string): PackageManifestIdentity | undefined {
	let current = existsSync(path) && statSync(path).isDirectory() ? resolve(path) : dirname(resolve(path));
	const resolvedFloor = floor ? resolve(floor) : undefined;
	while (true) {
		const manifestPath = resolve(current, "package.json");
		if (existsSync(manifestPath)) {
			try {
				const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { name?: unknown; version?: unknown };
				if (typeof manifest.name === "string" && manifest.name.trim()) {
					return {
						name: manifest.name.trim(),
						...(typeof manifest.version === "string" && manifest.version.trim() ? { version: manifest.version.trim() } : {}),
						root: current,
					};
				}
			} catch (error) {
				throw new Error(`Cannot read package identity from ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
		if (resolvedFloor && current === resolvedFloor) return undefined;
		const parent = dirname(current);
		if (parent === current) return undefined;
		if (resolvedFloor) {
			const fromFloor = relative(resolvedFloor, parent);
			if (fromFloor === ".." || fromFloor.startsWith(`..${sep}`) || isAbsolute(fromFloor)) return undefined;
		}
		current = parent;
	}
}

export function dedupeResolvedResources(resources: ResolvedLoadoutResource[]): ResolvedLoadoutResource[] {
	const byPath = new Map<string, ResolvedLoadoutResource>();
	for (const resource of resources) if (!byPath.has(resource.path)) byPath.set(resource.path, resource);
	return [...byPath.values()];
}

function pathContains(parent: string, child: string): boolean {
	const value = relative(resolve(parent), resolve(child));
	return value === "" || (!value.startsWith(`..${sep}`) && value !== ".." && !isAbsolute(value));
}

function owningResolvedResource(path: string, resources: ResolvedResourceLike[]): ResolvedResourceLike | undefined {
	const candidates = resources.filter((resource) => pathContains(resource.path, path));
	return candidates.sort((left, right) => right.path.length - left.path.length)[0];
}

function packageIdentityForResource(resource: ResolvedResourceLike): ParentPackageIdentity | undefined {
	if (resource.metadata.origin !== "package" || !resource.metadata.packageRoot) return undefined;
	const manifest = findNearestPackageIdentity(resource.path, resource.metadata.packageRoot);
	if (!manifest) return undefined;
	return {
		name: manifest.name,
		...(manifest.version ? { version: manifest.version } : {}),
		root: manifest.root,
		source: resource.metadata.source,
		scope: resource.metadata.scope,
	};
}

function catalogResource(
	kind: Exclude<ParentResourceKind, "skill">,
	resource: ResolvedResourceLike,
): ParentResourceEntry {
	const packageIdentity = packageIdentityForResource(resource);
	const id = resourceIdFromPath(resource.path);
	return {
		kind,
		id,
		canonicalId: canonicalExtensionId(packageIdentity?.name, id),
		path: resolve(resource.path),
		enabled: resource.enabled,
		source: resource.metadata.source,
		scope: resource.metadata.scope,
		origin: resource.metadata.origin,
		...(packageIdentity ? { package: packageIdentity } : {}),
	};
}

function skillCatalogEntry(skill: LoadedSkillLike, source: ResolvedResourceLike | undefined): ParentResourceEntry {
	const packageIdentity = source ? packageIdentityForResource(source) : undefined;
	return {
		kind: "skill",
		id: skill.name,
		canonicalId: skill.name,
		path: resolve(skill.filePath),
		enabled: source?.enabled ?? true,
		source: source?.metadata.source ?? "runtime",
		scope: source?.metadata.scope ?? "user",
		origin: source?.metadata.origin ?? "top-level",
		...(packageIdentity ? { package: packageIdentity } : {}),
	};
}

async function defaultDiscoveryDependencies(): Promise<ParentResourceDiscoveryDependencies> {
	const pi = await import("@earendil-works/pi-coding-agent");
	return {
		async resolve(options) {
			const agentDir = options.agentDir ?? pi.getAgentDir();
			const settingsManager = pi.SettingsManager.create(options.cwd, agentDir, { projectTrusted: options.projectTrusted });
			const manager = new pi.DefaultPackageManager({
				cwd: options.cwd,
				agentDir,
				settingsManager,
				commandOutput: "capture",
			});
			const resolved = await manager.resolve(async () => "skip") as ResolvedPathsLike;
			const resolvedSources = new Set([
				...resolved.extensions,
				...resolved.skills,
				...resolved.prompts,
				...resolved.themes,
			].map((resource) => resource.metadata.source));
			const installFailures = (resolved.installFailures ?? []).map((failure) => ({
				...failure,
				...(configuredPackageName(failure.source) ? { packageName: configuredPackageName(failure.source) } : {}),
			}));
			for (const configured of manager.listConfiguredPackages()) {
				if (resolvedSources.has(configured.source) || installFailures.some((failure) => failure.source === configured.source && failure.scope === configured.scope)) continue;
				const manifest = configured.installedPath
					? findNearestPackageIdentity(configured.installedPath, configured.installedPath)
					: undefined;
				installFailures.push({
					source: configured.source,
					scope: configured.scope,
					message: "Configured parent Package did not resolve without installation. It may be missing, version-mismatched, or contain no Pi resources.",
					...(manifest?.name || configuredPackageName(configured.source)
						? { packageName: manifest?.name ?? configuredPackageName(configured.source) }
						: {}),
				});
			}
			return { ...resolved, installFailures };
		},
		loadSkills(options, paths) {
			return pi.loadSkills({
				cwd: options.cwd,
				agentDir: options.agentDir ?? pi.getAgentDir(),
				skillPaths: paths,
				includeDefaults: false,
			}).skills;
		},
	};
}

export async function discoverParentResourceCatalog(
	options: DiscoverParentResourcesOptions,
	dependencies?: ParentResourceDiscoveryDependencies,
): Promise<ParentResourceCatalog> {
	const runtime = dependencies ?? await defaultDiscoveryDependencies();
	const resolved = await runtime.resolve(options);
	const extensions = resolved.extensions.map((resource) => catalogResource("extension", resource));
	const prompts = resolved.prompts.map((resource) => catalogResource("prompt", resource));
	const themes = resolved.themes.map((resource) => catalogResource("theme", resource));
	const enabledSkillSources = resolved.skills.filter((resource) => resource.enabled);
	const packageSkills = enabledSkillSources.flatMap((source) =>
		runtime.loadSkills(options, [source.path]).map((skill) => skillCatalogEntry(skill, source))
	);
	const loadedSkills = runtime.loadSkills(options, enabledSkillSources.map((resource) => resource.path));
	const skillsByName = new Map<string, ParentResourceEntry>();
	for (const skill of loadedSkills) {
		const source = owningResolvedResource(skill.filePath, enabledSkillSources);
		skillsByName.set(skill.name, skillCatalogEntry(skill, source));
	}
	for (const skill of options.liveSkills ?? []) {
		const source = owningResolvedResource(skill.path, resolved.skills);
		skillsByName.set(skill.name, skillCatalogEntry({ name: skill.name, filePath: skill.path }, source));
	}

	const packagesByRoot = new Map<string, ParentPackageIdentity>();
	for (const resource of [...extensions, ...packageSkills, ...skillsByName.values(), ...prompts, ...themes]) {
		if (resource.package && !packagesByRoot.has(resource.package.root)) packagesByRoot.set(resource.package.root, resource.package);
	}

	return {
		packages: [...packagesByRoot.values()].sort((left, right) => left.name.localeCompare(right.name) || left.root.localeCompare(right.root)),
		extensions,
		skills: [...skillsByName.values()],
		packageSkills,
		prompts,
		themes,
		installFailures: resolved.installFailures ?? [],
	};
}

function resourceReference(selector: string, resource: ParentResourceEntry): ResolvedLoadoutResource {
	return {
		selector,
		kind: resource.kind,
		id: resource.id,
		canonicalId: resource.canonicalId,
		path: resource.path,
		scope: resource.scope,
		...(resource.package ? {
			packageName: resource.package.name,
			...(resource.package.version ? { packageVersion: resource.package.version } : {}),
		} : {}),
	};
}

function availableNames(entries: ParentResourceEntry[]): string {
	return [...new Set(entries.map((entry) => entry.canonicalId))].sort().join(", ") || "(none)";
}

function resolveExtensionSelection(catalog: ParentResourceCatalog, selector: string): ParentResourceEntry {
	const separator = selector.startsWith("@") ? selector.indexOf(":", selector.indexOf("/") + 1) : selector.indexOf(":");
	const packageName = separator > 0 ? selector.slice(0, separator) : undefined;
	const relatedFailure = packageName
		? catalog.installFailures.find((failure) => failure.packageName === packageName)
		: undefined;
	if (relatedFailure) throw new Error(`Parent Extension '${selector}' is unavailable: ${relatedFailure.message}`);
	const matches = catalog.extensions.filter((entry) =>
		entry.canonicalId === selector || (!entry.package && entry.id === selector)
	);
	if (matches.length === 0) throw new Error(`Unknown parent Extension '${selector}'. Available Extensions: ${availableNames(catalog.extensions)}.`);
	if (matches.length > 1) {
		throw new Error(`Parent Extension '${selector}' is ambiguous: ${matches.map((entry) => `${entry.canonicalId} (${entry.path})`).join(", ")}.`);
	}
	const selected = matches[0];
	if (!selected.enabled) throw new Error(`Parent Extension '${selector}' is disabled: ${selected.path}.`);
	return selected;
}

function resolveSkillSelection(catalog: ParentResourceCatalog, selector: string): ParentResourceEntry {
	const matches = catalog.skills.filter((entry) => entry.id === selector);
	if (matches.length === 0) throw new Error(`Unknown parent Skill '${selector}'. Available Skills: ${catalog.skills.map((entry) => entry.id).sort().join(", ") || "(none)"}.`);
	if (matches.length > 1) throw new Error(`Parent Skill '${selector}' is ambiguous: ${matches.map((entry) => entry.path).join(", ")}.`);
	const selected = matches[0];
	if (!selected.enabled) throw new Error(`Parent Skill '${selector}' is disabled: ${selected.path}.`);
	return selected;
}

function resolvePackageSelection(catalog: ParentResourceCatalog, selector: string): {
	packageIdentity: ParentPackageIdentity;
	resources: ParentResourceEntry[];
} {
	const relatedFailure = catalog.installFailures.find((failure) => failure.packageName === selector);
	if (relatedFailure) throw new Error(`Parent Package '${selector}' is unavailable: ${relatedFailure.message}`);
	const matches = catalog.packages.filter((entry) => entry.name === selector);
	if (matches.length === 0) {
		throw new Error(`Unknown parent Package '${selector}'. Available Packages: ${[...new Set(catalog.packages.map((entry) => entry.name))].sort().join(", ") || "(none)"}.`);
	}
	if (matches.length > 1) throw new Error(`Parent Package '${selector}' is ambiguous: ${matches.map((entry) => entry.root).join(", ")}.`);
	const packageIdentity = matches[0];
	const resources = [
		...catalog.extensions,
		...catalog.packageSkills,
		...catalog.prompts,
		...catalog.themes,
	].filter((entry) => entry.enabled && entry.package?.root === packageIdentity.root);
	if (resources.length === 0) throw new Error(`Parent Package '${selector}' has no enabled Pi resources.`);
	return { packageIdentity, resources };
}

export function resolveParentLoadout(
	catalog: ParentResourceCatalog,
	selections: PersonaResourceSelection,
	projectTrusted: boolean,
): ResolvedParentLoadout {
	for (const [field, values] of Object.entries(selections) as Array<[keyof PersonaResourceSelection, string[]]>) {
		for (const value of values) {
			const error = validateResourceSelector(value, field);
			if (error) throw new Error(error);
		}
	}

	const packages: ResolvedLoadoutPackage[] = [];
	const extensions: ResolvedLoadoutResource[] = [];
	const skills: ResolvedLoadoutResource[] = [];
	const prompts: ResolvedLoadoutResource[] = [];
	const themes: ResolvedLoadoutResource[] = [];
	const appendResource = (selector: string, resource: ParentResourceEntry) => {
		const target = resource.kind === "extension"
			? extensions
			: resource.kind === "skill"
				? skills
				: resource.kind === "prompt"
					? prompts
					: themes;
		target.push(resourceReference(selector, resource));
	};

	for (const selector of selections.packages) {
		const resolved = resolvePackageSelection(catalog, selector);
		packages.push({
			name: resolved.packageIdentity.name,
			...(resolved.packageIdentity.version ? { version: resolved.packageIdentity.version } : {}),
			root: resolved.packageIdentity.root,
			scope: resolved.packageIdentity.scope,
		});
		for (const resource of resolved.resources) appendResource(selector, resource);
	}
	for (const selector of selections.extensions) appendResource(selector, resolveExtensionSelection(catalog, selector));
	for (const selector of selections.skills) appendResource(selector, resolveSkillSelection(catalog, selector));

	return {
		selections: {
			packages: [...selections.packages],
			extensions: [...selections.extensions],
			skills: [...selections.skills],
		},
		packages: [...new Map(packages.map((entry) => [entry.root, entry])).values()],
		extensions: dedupeResolvedResources(extensions),
		skills: dedupeResolvedResources(skills),
		prompts: dedupeResolvedResources(prompts),
		themes: dedupeResolvedResources(themes),
		projectTrusted,
	};
}
