// Production deploys set this true so inventory writes use live inventory/ keys
// and the live Counts tab. Preview / test-- deploys still stay isolated because
// isLiveInventoryDeploy also checks CONTEXT and the deploy URL.
export const DEPLOY_INVENTORY_LIVE = true;
