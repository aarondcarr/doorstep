/** Print the layers and fields of the Overture basemap archives: npx tsx scripts/tile-layers.ts */
import { PMTiles } from 'pmtiles';

const BASE = 'https://overturemaps-extras-us-west-2.s3.amazonaws.com/tiles/2026-11-18.0';

interface Layer {
  id: string;
  minzoom: number;
  maxzoom: number;
  fields: Record<string, string>;
}

for (const theme of ['base', 'transportation', 'buildings']) {
  const archive = new PMTiles(`${BASE}/${theme}.pmtiles`);
  const header = await archive.getHeader();
  const metadata = (await archive.getMetadata()) as { vector_layers: Layer[] };
  console.log(`${theme}: zoom ${header.minZoom}-${header.maxZoom}`);
  for (const layer of metadata.vector_layers) {
    console.log(`  ${layer.id} (z${layer.minzoom}-${layer.maxzoom}): ${Object.keys(layer.fields).join(' ')}`);
  }
}
