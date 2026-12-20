// apps/web/src/fonts.d.ts
//
// next/font/local takes file paths to woff2 assets; TypeScript needs a
// module declaration to import them from @fontsource-variable packages.
declare module "*.woff2" {
  const src: string;
  export default src;
}
