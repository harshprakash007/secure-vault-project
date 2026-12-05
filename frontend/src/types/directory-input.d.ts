// Folder picking: browsers support these attributes, but React's types don't list them.
import "react";

declare module "react" {
  interface InputHTMLAttributes<T> {
    webkitdirectory?: string;
    directory?: string;
  }
}
