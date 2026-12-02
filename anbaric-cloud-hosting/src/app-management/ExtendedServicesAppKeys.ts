import {ExtendedServicesKeys} from "anbaric-extended-services";

/* What an app needs to call Anbaric Extended Services: where they are, which
   tenant it belongs to, and its own key, derived from the tenant's key on
   every deploy - so a master that has since been replaced reaches the app on
   its next deploy. The key goes into the app's environment as it is: it only
   proves which app is calling, the task definition holding it is readable
   only by those who run the platform, and a secret per app would fill the
   secret store for no gain. */
class ExtendedServicesAppKeys {

    constructor(readonly url : string,
                readonly tenant : string,
                private tenantKey : string) {
    }

    keyFor(appName : string) : string {
        return ExtendedServicesKeys.appKey(this.tenantKey, appName);
    }

}

export { ExtendedServicesAppKeys };
