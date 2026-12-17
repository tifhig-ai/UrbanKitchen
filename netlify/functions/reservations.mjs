import { withLambda } from "@netlify/aws-lambda-compat";
import reservations from "./lib/reservations-http.js";

export default withLambda(reservations.handler);
