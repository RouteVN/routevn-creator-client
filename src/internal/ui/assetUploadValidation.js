import { assetSizeAlert, filterAssetFilesBySize } from "../assetFileSize.js";

export const filterAssetUploadFiles = (
  { appService, i18n },
  files,
  requireAllFiles = false,
) =>
  filterAssetFilesBySize(
    files,
    (rejected) => {
      appService.showAlert(assetSizeAlert(rejected, i18n.appPage));
    },
    requireAllFiles,
  );
