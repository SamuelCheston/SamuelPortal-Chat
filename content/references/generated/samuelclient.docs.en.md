---
title: SamuelClient documentation
url: https://github.com/CoreMatch/SamuelClient/blob/main/docs/minecraft-launcher-standard.md
publishedAt: 2026-11-25
summary: Cross-platform Minecraft launcher built with Wails: vanilla, Fabric and Forge profiles, Java management, offline and HRPAuth account login.
tags: cross-platform, desktop-app, fabric, forge, go, hrpauth, launcher, minecraft, react, typescript, wails
lang: en
status: canonical
source: github
topic: docs
repo: CoreMatch/SamuelClient
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# SamuelClient documentation

> Source: https://github.com/CoreMatch/SamuelClient/blob/main/docs/minecraft-launcher-standard.md
> Repository: CoreMatch/SamuelClient
> Branch: main
> Description: Cross-platform Minecraft launcher built with Wails: vanilla, Fabric and Forge profiles, Java management, offline and HRPAuth account login.
> Topics: cross-platform, desktop-app, fabric, forge, go, hrpauth, launcher, minecraft, react, typescript, wails
> Last updated: 2026-11-25
> Fetched at: 2026-11-30T09:56:02.204Z
## docs/minecraft-launcher-standard.md

Source: https://github.com/CoreMatch/SamuelClient/blob/main/docs/minecraft-launcher-standard.md

# Executive summary
This document examines in depth the launch flow and command-line rules of Minecraft Java Edition, covering the command-line options and environment variables of the official launcher, as well as mechanisms such as the game directory, asset files, version JSON and authentication tokens. We compare the differences across launch scenarios, focusing on the specific requirements for injecting authentication through **Authlib-Injector**, **offline mode** (no authentication server), a **clean vanilla client**, **installing the Forge mod loader** and **installing the Fabric mod loader**. The document lists the required and optional JVM parameters and launcher parameters for each scenario, gives Bash example commands, and discusses common pitfalls and security considerations. Finally it provides a comparison table and a flow diagram (Mermaid) laying out the execution order launcher → authentication → JVM → game. All examples use Linux Bash syntax; Windows differences are called out explicitly.

## Official launcher command-line options and environment variables
The official Minecraft launcher itself also supports some command-line options. The new launcher (version 2.x) supports parameters such as `--demo` (demo mode) and `--workDir <path>` (specify the location of the `.minecraft` directory). For example, `--workDir .` lets the launcher use the current directory as the game directory. The launcher also supports options such as `--clean` (clean the game and runtime directories). However, these are parameters of the launcher itself and do not affect the JVM launch parameters of the game process.

When actually launching the game, the launcher constructs a complete `java` invocation: specifying `-cp` classpath, `-Djava.library.path` pointing to the native library directory, the main class (usually `net.minecraft.client.main.Main`) and the game arguments. For example, the official command might look like:

```bash
java -Djava.library.path=/path/to/natives \
     -cp "/path/to/libs/*" \
     net.minecraft.client.main.Main \
     --username 玩家名 --version 1.20.4 --gameDir "/home/user/.minecraft" \
     --assetsDir "/home/user/.minecraft/assets" --assetIndex 1.20.4 \
     --uuid <UUID> --accessToken <TOKEN> --userType mojang --versionType release
```

Here `-Djava.library.path` points to the extracted native files (natives), and the classpath includes all library Jars. The main class `Main` is in the `com.mojang:minecraft` package. Game arguments (such as `--username`, `--uuid`, `--accessToken`, etc.) come from the version JSON and the session data returned by authentication. Note that on Windows the launcher extracts native libraries to the `%TEMP%` directory, which must be specified via `-Djava.library.path`; on Linux the `natives` folder is generally specified. Regarding environment variables, **a system-level `_JAVA_OPTIONS` may affect launching** (for example forcing memory settings), and you should make sure it does not interfere with Minecraft.

## 1) Authlib-Injector injected authentication
**Explanation:** Authlib-Injector is a proxy library that allows a self-hosted login server (Yggdrasil API) to replace the official Mojang server. By loading it as a Java Agent, authentication requests in the game process are redirected to the specified address. This is very useful for using a private account database or a test server. Injection requires specifying the proxy Jar path and the target server URL, for example `-javaagent:/path/authlib-injector.jar=https://my.auth.server`.

**Parameter requirements:** The JVM parameters must include `-javaagent`:
- `-javaagent:/absolute/path/authlib-injector.jar=<authentication server URL>`. For example `-javaagent:/home/user/libs/authlib-injector.jar=http://localhost:8080`.
- Other JVM parameters can be set as usual (memory, GC, etc.).
The game program arguments are basically the same as online mode: `--username`, `--uuid`, `--accessToken`, etc. must be provided, except that these values should come from the custom authentication server interface. The format is the same as official (UUID without hyphens, accessToken usually a 20+ character hexadecimal string). You can use `--userType mojang` or another unmigrated account type.

**Example command (Linux Bash):**
```bash
java -javaagent:/opt/auth/authlib-injector.jar=https://auth.example.com \
     -Djava.library.path=./natives \
     -cp "./libraries/*:versions/1.20.4/1.20.4.jar" \
     net.minecraft.client.main.Main \
     --username OfflineUser --version 1.20.4 \
     --gameDir "/home/user/.minecraft" --assetsDir "/home/user/.minecraft/assets" \
     --assetIndex 1.20.4 --uuid 0123456789abcdef0123456789abcdef \
     --accessToken AB12CD34EF56GH78IJ90KL12MN34OP56 \
     --userType mojang
```
Replace `--accessToken` and `--uuid` with valid values obtained from your own authentication server.

**Environment variables:** No special environment variables; just make sure the system can find the Java executable. You can specify Java via `JAVA_HOME` or by modifying PATH.

**Classpath assembly:** The classpath is the same as a normal launch and includes all libraries defined by the version JSON. Authlib-Injector itself does not need to be on the classpath; it only needs to be loaded as a Java Agent.

**Caveats and security:** Authlib-Injector changes how the client interacts with the official authentication server, so make sure the **authentication service is trusted and encrypted**. Access tokens are still sensitive information and should not be leaked in logs or on the command line. Be aware of the risks when using HTTP; HTTPS is recommended. Because the in-game and out-of-game UUID is submitted by the client, using a forged UUID can cause mismatches with server-side data.

## 2) Offline mode launch
**Explanation:** In offline mode the game does not connect to the Mojang authentication server, and players can enter the game locally with any username. This mode is often used in offline environments or for testing, but in multiplayer (non-offline-mode servers) real player identities cannot be distinguished. Offline launch still needs to provide fabricated session information to the game process.

**Parameter requirements:** Similar to normal mode, but generating an "offline" token:
- `--username`: offline username (arbitrary, but corresponding to the in-game character).
- `--uuid`: an offline UUID generated from the username (can be computed via `UUID.nameUUIDFromBytes("OfflinePlayer:"+username)`, or any fixed value).
- `--accessToken`: an arbitrary string (for example a fixed random value reused across launches). Launchers such as PolyMC generate a random token.
- `--userType legacy` (legacy account) or `--userType offline`. Official examples mostly use `legacy`.
- Other version-related parameters: `--version`, `--gameDir`, `--assetsDir`, `--assetIndex`, etc. are the same as a normal launch.
For example:
```bash
java -Djava.library.path=./natives \
     -cp "./libraries/*:versions/1.20.4/1.20.4.jar" \
     net.minecraft.client.main.Main \
     --username MyOfflineName --version 1.20.4 \
     --gameDir "/home/user/.minecraft" --assetsDir "/home/user/.minecraft/assets" \
     --assetIndex 1.20.4 --uuid 9f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c \
     --accessToken OFFLINETOKEN1234567890 --userType legacy
```

**Environment variables:** Same as normal mode; no extra variables needed.

**Classpath assembly:** Same as vanilla. Use the libraries and game Jar from the version JSON.

**Caveats and security:** Offline mode has no identity verification, and anyone can log in with the same username (and offline UUID), so it can only be used in a trusted single-player environment. Do not enable offline mode on a public server, or it is easy to impersonate others. Offline tokens and UUIDs do not involve sensitive information, but it is still advisable not to leak habitual usernames and UUID information in command-line history.

## 3) Vanilla (clean client) launch
**Explanation:** A vanilla launch is the online-mode launch officially recommended. The launcher first obtains `accessToken`, `clientToken` and the player's `uuid` through the Mojang/Yggdrasil service. It then constructs the command line to launch the game main class `net.minecraft.client.main.Main`. Throughout the flow, access to the Mojang API strictly follows the [wiki.vg authentication flow](https://wiki.vg/Authentication), and tokens are usually hexadecimal strings.

**Parameter requirements:** Required game parameters include:
- `--username <username>`: online account name.
- `--uuid <player UUID>`: the character UUID returned by Mojang (without hyphens).
- `--accessToken <access token>`: the token obtained from the Mojang login interface.
- `--userType mojang` (or Microsoft account type `msa`), `--versionType release` (or a version type such as `release`, `snapshot`, etc.).
- `--gameDir <game directory>`: the game home directory (default `~/.minecraft`).
- `--assetsDir <asset directory>`: the asset directory (default `<gameDir>/assets`).
- `--assetIndex <asset version>`: generally the same as the game version number.
- JVM parameters such as `-Xmx`, `-Xms` can specify the heap size as needed. `-Djava.library.path` pointing to the native library (natives) directory **must be included**.
Example:
```bash
java -Xms1G -Xmx2G -Djava.library.path=./natives \
     -cp "./libraries/*:versions/1.20.4/1.20.4.jar" \
     net.minecraft.client.main.Main \
     --username Steve --version 1.20.4 \
     --gameDir "/home/user/.minecraft" \
     --assetsDir "/home/user/.minecraft/assets" \
     --assetIndex 1.20.4 \
     --uuid 123e4567e89b12d3a456426655440000 \
     --accessToken a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6 \
     --userType mojang --versionType release
```
(`--uuid` and `--accessToken` here need to be obtained through the official authentication interface.)

**Environment variables:** Use the Java available on the system; usually set `JAVA_HOME` or modify PATH to use the correct Java version. The Java version should meet the official requirements (currently around Java 17 or above).

**Classpath assembly:** All libraries listed by the version JSON must be added to the classpath, including `com.mojang:authlib`, `com.mojang:realms`, etc. A script or library can automatically parse `~/.minecraft/versions/1.20.4/1.20.4.json` to generate the classpath. Do **not** manually omit any required library, otherwise classes will be missing and it will crash.

**Common issues and caveats:** On Windows the classpath separator is `;`, on Linux/macOS it is `:`. Make sure the `natives` directory exists and matches the `-Djava.library.path` path, otherwise the game will fail to load native libraries. Launcher version updates change the version directory name (such as `1.20.4`), so adjust the command promptly. Because user tokens and UUIDs come from secure APIs, never hard-code username/password information; a leaked token may be used by others to log in.

## 4) Launch with Forge mods
**Explanation:** Forge is a commonly used mod loader that extends the official launch flow. Versions 1.12 and earlier use LaunchWrapper and need a Tweaker added to the command line to activate Forge. Newer Forge versions have migrated to Mojang's new launch system (similar to Fabric) but still need some parameters specified. Overall, the game main class is still called on launch, just with Forge's core code loaded.

**Parameter requirements (using Forge 1.12 as an example):**
- The main class changes to `net.minecraft.launchwrapper.Launch` (provided by Forge).
- Add the `--tweakClass net.minecraftforge.fml.common.launcher.FMLTweaker` parameter. This tells Minecraft to launch using the Forge Tweaker.
- Add `--versionType Forge` or another version identifier.
- The remaining parameters are the same as vanilla: `--username`, `--uuid`, `--accessToken`, `--gameDir`, `--assetsDir`, etc.
- There may also be Forge-specific parameters (newer versions may add them automatically): such as `--launchTarget forgeclient`, `--fml.forgeVersion <version>`, `--fml.mcVersion <MC version>`, etc.; see the version JSON or install script for details.
Example (Forge 1.12.2):
```bash
java -Djava.library.path=./natives \
     -cp "./libraries/*:forge-1.12.2.jar" \
     net.minecraft.launchwrapper.Launch \
     --username Alex --version 1.12.2 \
     --gameDir "/home/user/.minecraft" \
     --assetsDir "/home/user/.minecraft/assets" \
     --assetIndex 1.12 \
     --uuid 123e4567e89b12d3a456426655440000 \
     --accessToken abcdef0123456789abcdef0123456789 \
     --userType mojang \
     --tweakClass net.minecraftforge.fml.common.launcher.FMLTweaker \
     --versionType Forge
```
Here `forge-1.12.2.jar` is the client Jar generated by the Forge installation (containing the modifications). In newer Forge/ForgeGradle logic, the main class may be set to `Launch` automatically and the Tweaker parameter is managed by the version JSON, so no manual specification is needed.

**Environment variables:** Same as vanilla; no extra requirements.

**Classpath assembly:** The classpath must include all Minecraft libraries **plus** the Forge core library (usually `forge-<ver>-universal.jar` in the version directory). Refer to the corresponding `forge-<ver>.json` file for the specific library list; it usually inherits and appends extra libraries. Do not omit dependencies such as `net.minecraftforge:launchwrapper`.

**Caveats:** Forge adds a Tweaker to the command line so server-side session validation still uses the native flow. Make sure to use a genuinely valid `accessToken`. The Tweaker path may vary between Forge versions (see the corresponding documentation or version JSON). As with vanilla launch, ensure the native library path is correct and use the same `--uuid` and `--accessToken` format. Because Forge itself does not validate command-line parameters, using the wrong Tweaker name or omitting a required parameter will prevent the game from starting (typically showing "Could not find or load main class" or crashing).

## 5) Launch with Fabric mods
**Explanation:** Fabric is another lightweight mod loader. After the Fabric loader is installed, launching uses its dedicated main class (such as **Knot**) instead of Minecraft's original main class. That main class initializes the Fabric environment and then calls the Minecraft code. The Fabric launch flow is similar to vanilla but needs the Fabric Loader Jar.

**Parameter requirements:**
- The main class changes to a class provided by Fabric Loader: newer versions commonly use `net.fabricmc.loader.launch.knot.KnotClient` (Fabric Loader 0.7+) or `net.fabricmc.loader.launch.FabricClient` (older Fabric versions).
- Other parameters are the same as vanilla: `--username`, `--uuid`, `--accessToken`, `--gameDir`, `--assetsDir`, `--assetIndex`, etc.
- No `--tweakClass` parameter is needed. Fabric handles mod loading itself.
Example (Fabric 1.20.4):
```bash
java -Djava.library.path=./natives \
     -cp "./libraries/*:fabric-loader-0.14.23.jar:game.jar" \
     net.fabricmc.loader.launch.knot.KnotClient \
     --username Herobrine --version 1.20.4 \
     --gameDir "/home/user/.minecraft" \
     --assetsDir "/home/user/.minecraft/assets" \
     --assetIndex 1.20.4 \
     --uuid 123e4567e89b12d3a456426655440000 \
     --accessToken deadbeefdeadbeefdeadbeefdeadbeef \
     --userType mojang --versionType release
```
Here `fabric-loader-0.14.23.jar` is the Loader Jar generated by the Fabric installer, and `game.jar` is the vanilla `1.20.4.jar` or a renamed game Jar. After loading, the KnotClient main class finds and injects all Fabric mods.

**Environment variables:** Same as vanilla; no special requirements.

**Classpath assembly:** The classpath must include all game libraries and the Fabric Loader Jar. Fabric's version JSON specifies the Loader and library locations, generally including `com.mojang:authlib`, Fabric Loader itself and its dependencies. Refer to `versions/1.20.4-fabric.json`. Do not omit the Fabric Loader Jar.

**Caveats:** Do not mix an incorrect Loader version with the game main Jar when launching Fabric, or you will get a `NoClassDefFoundError`. Make sure the Loader version is compatible with the game version. Fabric does not depend on the LaunchWrapper Tweaker, so many parameters are saved, but classpath setup is more complex. Access tokens are still managed by Mojang; Fabric does not change that flow.

## Parameter comparison table

| Parameter/scenario      | Authlib-Injector injected authentication | Offline mode     | Vanilla online       | Forge     | Fabric      |
|---------------|-------------------------|------------|--------------|----------|------------|
| `-javaagent`  | `yes: -javaagent:/path/authlib-injector.jar=<auth server>` | none         | none           | none       | none         |
| `--accessToken` | token provided by the custom server    | arbitrary offline token   | from official Mojang | from Mojang | from Mojang |
| `--uuid`      | UUID provided by the custom server   | offline UUID (e.g. computed from `OfflinePlayer:`) | UUID returned officially  | UUID returned officially  | UUID returned officially  |
| `--userType`  | `mojang` (or a custom type)| `legacy` (or `offline`) | `mojang` (or `msa`) | `mojang` (or `msa`) | `mojang` (or `msa`) |
| `--versionType` | usually `release`        | `release`  | `release`    | `Forge` | `release`  |
| `--tweakClass` | none                    | none         | none           | `net.minecraftforge.fml.common.launcher.FMLTweaker` | none         |
| Main class   | `net.minecraft.client.main.Main` | `net.minecraft.client.main.Main` | `net.minecraft.client.main.Main` | `net.minecraft.launchwrapper.Launch` | `net.fabricmc.loader.launch.knot.KnotClient` |
| Classpath        | vanilla libraries + injector Jar not on classpath | vanilla libraries      | vanilla libraries         | vanilla libraries + Forge core Jar | vanilla libraries + Fabric Loader Jar |

## Launch flow sequence diagram (Mermaid)

```mermaid
flowchart LR
  A[Launcher starts] --> B[Authentication flow]
  B --> C{Online mode?}
  C -- Yes --> D[Call Mojang/Yggdrasil<br/>to get accessToken/UUID]
  C -- No (offline/injected) --> E[Skip official authentication<br/>generate or redirect token]
  D --> F[Assemble JVM arguments and classpath]
  E --> F
  F --> G[Start the Java process]
  G --> H[Run the game main class (Main)]
```

Diagram notes: the launcher first enters the authentication phase (in online mode it requests a token from the server; in offline or Authlib-Injector mode it skips the official server), and after obtaining the necessary `accessToken` and `UUID`, it adds the libraries and assets from the version JSON to the classpath and assembles the JVM launch parameters. Finally it starts the `java` process, runs the main class (such as `net.minecraft.client.main.Main`, `Launch` or Fabric's main class), and enters the game.

**References:** Official launcher command-line options come from the Minecraft Wiki; Authlib-Injector usage comes from its documentation; vanilla and Forge launch parameter examples come from community discussions; the Yggdrasil authentication flow and token format refer to wiki.vg.
