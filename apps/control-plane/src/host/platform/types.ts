/** Everything the host app needs to know about one operating system.
 * All other host code is shared; keep OS checks out of it. */
export type RunCommand = (command: string, args: string[]) => Promise<void>;

export type HostPlatform = {
    /** Per-user folder holding the private Firefox, its profile, the token and logs. */
    stateDir(env: Record<string, string | undefined>, home: string): string;
    /** Mozilla download-service `os` value for this CPU, or null when Mozilla ships no build for it. */
    firefoxDownloadOs(arch: string): string | null;
    /** File name for the downloaded archive (some tools need the right extension). */
    archiveName: string;
    /** Unpack a verified Mozilla archive into `destination`, an existing empty folder.
     * Must not touch any other Firefox, shortcuts, default-browser settings or the registry where avoidable. */
    unpackFirefox(archive: string, destination: string, run: RunCommand): Promise<void>;
    /** Firefox executable inside a folder filled by `unpackFirefox`. */
    firefoxExecutable(destination: string): string;
    /** Command that opens a URL in the user's default browser (used only for the first-launch progress page). */
    openUrlCommand(url: string): { command: string; args: string[] };
    /** Folder containing the packaged `firefox-extension`, given the running executable's path. */
    resourcesDir(executablePath: string): string;
};
