import {
  NotFoundError,
  assertSupportedRuntime,
  createMemoryRegistry,
  createMemoryStorage,
  createSynapseStorage,
  createViemRegistry,
  openVolume,
  type HistoryEntry,
  type Registry,
  type Stat,
  type Storage,
  type SynapseLike,
  type Volume,
} from "fil-folders";
import type { Address, Hex } from "viem";
import { DEFAULT_VOLUME, registryConfig, type ChainChoice } from "@provenstorage/sponsored-client";
import { withTransientRetry } from "./rpc-retry.ts";
import { RPC_URLS, ensureWalletChain, lazy, type Eip1193Provider } from "./storage.ts";

/** Same volume as ProvenStorage / Filecoin Drive. The registry key is keccak256(name). */
export const VOLUME_NAME = DEFAULT_VOLUME;

export const TREPEN_DIR = "/TrePen";
export const TREGRID_DIR = "/TreGrid";
export const PROVENDECK_DIR = "/ProvenDeck";
export const PROVENBOARD_DIR = "/ProvenBoard";
/** New ProvenPen / ProvenGrid / ProvenDeck filenames. Older .trepen, .tregrid, .fipen, .figrid, .felarumi, .felanumio still open. */
export const PEN_EXT = ".pspen";
export const GRID_EXT = ".psgrid";
export const DECK_EXT = ".psdeck";
export const BOARD_EXT = ".psboard";
export const DECK_MIME = "application/vnd.feladeck+json";
export const BOARD_MIME = "application/vnd.felaboard+json";
export const NATIVE_EXT_RE = /\.(pspen|psgrid|psdeck|psboard|trepen|tregrid|fipen|figrid|felarumi|felanumio)$/i;

export function nativeExt(kind: "felarumi" | "felanumio" | "feladeck"): string {
  if (kind === "feladeck") return DECK_EXT;
  return kind === "felarumi" ? PEN_EXT : GRID_EXT;
}

export function stripNativeExt(name: string): string {
  return name.replace(NATIVE_EXT_RE, "");
}

/** Legacy folders. New saves use /TrePen and /TreGrid (.pspen / .psgrid). These stay listed. */
export const FELARUMI_DIR = "/Felarumi";
/** Folders from before the Tre rename. Still listed. */
export const FIPEN_DIR = "/FiPen";
export const FIGRID_DIR = "/FiGrid";
export const FELANUMIO_DIR = "/Felanumio";

/** Calibration v1 FolderRegistry (createViemRegistry migrates to v2). Mainnet uses FolderRegistryV2. */
export const CALIBRATION_REGISTRY = "0x4893FfF3611240fbB4Be68eFe4AA0Ec634279331" as const;
export const CALIBRATION_FROM_BLOCK = 4207373n;
export const MAINNET_REGISTRY = "0x0ADf3E4fc709EAC4973Ca5D17FCfEB10eB7b01EB" as const;
export const MAINNET_FROM_BLOCK = 6580537n;

/** Kept for older UI copy; both networks now have a registry. */
export const NO_REGISTRY_NOTICE = "no registry on this network";

export function registryFor(network: "mainnet" | "calibration"): { address: Address; fromBlock: bigint } {
  return registryConfig(network as ChainChoice);
}

export function snapshotPath(kind: "felarumi" | "felanumio" | "feladeck", title: string): string {
  const clean = title.replace(/[\\/\u0000]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";
  const dir = kind === "felarumi" ? TREPEN_DIR : kind === "felanumio" ? TREGRID_DIR : PROVENDECK_DIR;
  const ext = nativeExt(kind);
  return `${dir}/${clean}${ext}`;
}

export interface SaveResult {
  path: string;
  pieceCid: string;
  rootCid: string;
  version: bigint;
}

/** Write a snapshot into the ProvenStorage volume and compare-and-swap the registry head. */
export async function saveSnapshot(opts: {
  kind: "felarumi" | "felanumio" | "feladeck";
  title: string;
  bytes: Uint8Array;
  owner: Address;
  storage: Storage;
  registry: Registry;
}): Promise<SaveResult> {
  assertSupportedRuntime();
  const volume = await openVolume({
    storage: opts.storage,
    registry: opts.registry,
    owner: opts.owner,
    name: VOLUME_NAME,
  });
  const path = snapshotPath(opts.kind, opts.title);
  const mime = opts.kind === "felarumi" ? "application/vnd.felarumi+json" : opts.kind === "felanumio" ? "application/vnd.felanumio+json" : DECK_MIME;
  const stat = await volume.put(path, opts.bytes, { mime });
  const history = await volume.history();
  const latest = history[history.length - 1];
  return {
    path,
    pieceCid: stat.pieceCid ?? "",
    rootCid: latest?.pieceCid ?? "",
    version: latest?.version ?? 0n,
  };
}

export async function listSnapshots(volume: Volume, dir: string): Promise<Stat[]> {
  try {
    return await volume.ls(dir);
  } catch (error) {
    if (error instanceof NotFoundError) return [];
    throw error;
  }
}

export async function volumeHistory(volume: Volume, path?: string): Promise<HistoryEntry[]> {
  return volume.history(path);
}

export function memoryVolumeParts(owner: Address): { storage: Storage; registry: Registry } {
  return { storage: createMemoryStorage(), registry: createMemoryRegistry(owner) };
}

/** Drive volume on Calibration or mainnet. Tests pass storage, registry, and owner and never touch the network. */
export async function openDriveVolume(opts: {
  network?: "mainnet" | "calibration";
  privateKey?: string;
  provider?: Eip1193Provider;
  synapse?: SynapseLike;
  storage?: Storage;
  registry?: Registry;
  owner?: Address;
}): Promise<Volume> {
  assertSupportedRuntime();
  if (opts.storage && opts.registry && opts.owner) {
    return openVolume({ storage: opts.storage, registry: opts.registry, owner: opts.owner, name: VOLUME_NAME });
  }
  const network = opts.network ?? "calibration";
  const live = await liveVolume(network, opts);
  return openVolume({
    storage: opts.storage ?? (opts.synapse ? createSynapseStorage(opts.synapse) : live.storage),
    registry: opts.registry ?? live.registry,
    owner: opts.owner ?? live.owner,
    name: VOLUME_NAME,
  });
}

/** @deprecated use openDriveVolume; kept for tests and existing call sites. */
export async function openCalibrationVolume(opts: Parameters<typeof openDriveVolume>[0]): Promise<Volume> {
  return openDriveVolume({ ...opts, network: opts.network ?? "calibration" });
}

async function liveVolume(network: "mainnet" | "calibration", opts: { privateKey?: string; provider?: Eip1193Provider; synapse?: SynapseLike }): Promise<{
  storage: Storage;
  registry: Registry;
  owner: Address;
}> {
  const { createPublicClient, createWalletClient, custom, http } = await lazy(() => import("viem"));
  const { privateKeyToAccount } = await lazy(() => import("viem/accounts"));
  const chains = await lazy(() => import("@filoz/synapse-core/chains"));
  const { Synapse } = await lazy(() => import("@filoz/synapse-sdk"));
  const chain = network === "mainnet" ? chains.mainnet : chains.calibration;
  const rpc = withTransientRetry(http(RPC_URLS[network]));
  const deployed = registryFor(network);
  let account: Address | ReturnType<typeof privateKeyToAccount>;
  let transport: ReturnType<typeof http> | ReturnType<typeof custom>;
  if (opts.privateKey) {
    const hex = (opts.privateKey.startsWith("0x") ? opts.privateKey : "0x" + opts.privateKey) as Hex;
    account = privateKeyToAccount(hex);
    transport = rpc;
  } else if (opts.provider) {
    const accounts = (await opts.provider.request({ method: "eth_requestAccounts" })) as string[];
    const address = accounts[0];
    if (!address) throw new Error("The wallet did not return an account");
    account = address as Address;
    await ensureWalletChain(opts.provider, network);
    transport = custom(opts.provider, { retryCount: 0 });
  } else {
    throw new Error("Connect a wallet or enter a key");
  }
  const owner = (typeof account === "string" ? account : account.address) as Address;
  const publicClient = createPublicClient({ chain, transport: rpc });
  const walletClient = createWalletClient({ account, chain, transport });
  const synapse = opts.synapse
    ? opts.synapse
    : new Synapse({
        // Reads use the public RPC; only signing goes to the wallet.
        client: Synapse.create({ account, chain, transport, source: "felarumi" }).client,
        readClient: publicClient,
        source: "felarumi",
      } as unknown as ConstructorParameters<typeof Synapse>[0]);
  return {
    storage: createSynapseStorage(synapse),
    registry: createViemRegistry({
      address: deployed.address,
      publicClient,
      walletClient,
      fromBlock: deployed.fromBlock,
      signer: "auto",
    }),
    owner,
  };
}
