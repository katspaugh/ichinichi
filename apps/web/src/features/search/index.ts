import type { Feature } from "../../ui/feature";
import { SearchButton, SearchDialog } from "./SearchDialog";
import { Search } from "./service";

export { Search };

export const search: Feature = {
  name: "search",
  layer: Search.layer,
  HeaderAction: SearchButton,
  Overlay: SearchDialog,
};
