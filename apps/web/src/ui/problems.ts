/** What to tell the user about an error, by its tag. */
export function explain(error: { readonly _tag: string }): string {
  switch (error._tag) {
    case "StoreFull":
      return "This device is out of space.";
    case "StoreUnavailable":
      return "This browser does not let the app store anything. Private windows often do this.";
    case "NewerFormat":
    case "StoreOutdated":
      return "A newer version of the app has changed this. Copy anything unsaved, then reload.";
    case "StoreBlocked":
      return "Another tab runs an older version of the app. Close it, then reload.";
    case "UnknownKey":
      return "This was encrypted with a key that is not on this device yet.";
    case "Tampered":
    case "MalformedNote":
    case "StoreDamaged":
      return "Something stored is damaged. It is kept as it is.";
    case "RolledBack":
      return "The server sent an older version. Yours is kept.";
    case "DayClosed":
      return "This day is read only.";
    case "DayNotOpen":
      return "This day is not open yet. Try again once you see its note.";
    case "UnreadableImage":
      return "This browser cannot read it as an image.";
    case "JournalBusy":
      return "Another tab keeps changing this note.";
    default:
      return "Something went wrong in the app.";
  }
}
