export const defaultResearchMinutes=60;
export const researchId=value=>typeof value==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
export const activeResearch=status=>status==="queued" || status==="running";
export const resumableResearch=status=>["paused","interrupted","timed_out"].includes(status);
export function validResearchMinutes(value){return Number.isSafeInteger(value) && value>=1 && Number.isSafeInteger(Date.now()+value*60000);}
export const approvalWaitMs=10*60*1000;
