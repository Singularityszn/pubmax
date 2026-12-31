import type * as THREE from "three";
import type { PalModelLook } from "@/lib/palLook";

export type PalEngineParts = Pick<typeof THREE, "BufferAttribute" | "BufferGeometry" | "Color" | "DoubleSide" | "FrontSide" | "Group" | "Matrix4" | "Mesh" | "MeshBasicMaterial" | "MeshStandardMaterial" | "Vector3" | "Vector4">;
export function createPalLook(parts: PalEngineParts, model: THREE.Group, body: THREE.Group): { apply(look: PalModelLook): void; dispose(): void };
