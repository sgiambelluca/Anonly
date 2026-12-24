import type { EncodedPageImage } from "@anonly/anonymization-core";

/** Una imagen que eligió o dibujó el usuario: la firma, un logo. Vive en memoria. */
export interface PickedImage {
  readonly url: string;
  readonly image: EncodedPageImage;
}
