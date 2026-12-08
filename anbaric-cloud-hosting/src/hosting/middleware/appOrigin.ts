import {Request} from "../Request";

const LOCAL_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/* The address a caller used to reach an app. Requests arrive here over plain
   HTTP from the load balancer, but every address a caller can use is HTTPS,
   except a platform running on this machine. */
const appOrigin = (request : Request) : string => {
    const host = request.header("host") ?? "localhost";
    return `${LOCAL_HOSTS.test(host) ? "http" : "https"}://${host}`;
};

export { appOrigin };
