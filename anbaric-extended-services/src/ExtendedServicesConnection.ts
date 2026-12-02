/* Where Anbaric Extended Services are and who is calling. In Anbaric Cloud
   the platform gives every app all four in its environment
   (ANBARIC_EXTENDED_SERVICES_URL, ANBARIC_TENANT, ANBARIC_APP_ID and
   ANBARIC_EXTENDED_SERVICES_KEY), so an app passes nothing. */
type ExtendedServicesConnection = {
    baseUrl? : string,
    tenant? : string,
    app? : string,
    key? : string,
};

export type { ExtendedServicesConnection };
