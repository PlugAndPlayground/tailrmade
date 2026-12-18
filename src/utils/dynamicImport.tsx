import React from 'react';
import InterfaceController from '../InterfaceController';

// Packages load from here and run as ordinary modules in the page.
export const NPM_CDN = 'https://esm.run/';

const isUrl = (nameOrUrl: string) => /^https?:\/\//.test(nameOrUrl);

// For the snackbar: a URL shows only its file name.
const displayName = (nameOrUrl: string) =>
  isUrl(nameOrUrl)
    ? new URL(nameOrUrl).pathname.split('/').pop() || nameOrUrl
    : nameOrUrl;

export class DynamicImport {
  private static dynamicImports: Record<string, any> = {};
  public static tryGetImportImmediately(nameOrUrl: string) {
    return DynamicImport.dynamicImports[nameOrUrl];
  }

  // Takes an npm package name (optionally with @version), loaded from esm.run,
  // or the full URL of an ES module, for packages that aren't on npm.
  public static async dynamicImport(nameOrUrl: string): Promise<any> {
    if (DynamicImport.dynamicImports[nameOrUrl] == undefined) {
      const name = displayName(nameOrUrl);
      InterfaceController.showSnackBar(
        <span>
          Installing <b>{name}</b> ...
        </span>,
        {
          key: nameOrUrl,
        },
      );
      console.time(`${name} imported`);
      const url = isUrl(nameOrUrl) ? nameOrUrl : NPM_CDN + nameOrUrl;
      DynamicImport.dynamicImports[nameOrUrl] = await import(
        /* webpackIgnore: true */ url
      );
      console.timeEnd(`${name} imported`);
      InterfaceController.hideSnackBar(nameOrUrl);
      InterfaceController.showSnackBar(
        <span>
          <b>{name}</b> was installed
        </span>,
      );
    }
    return DynamicImport.dynamicImports[nameOrUrl];
  }
}
