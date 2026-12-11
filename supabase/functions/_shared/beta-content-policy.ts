export function containsUnattributedPersonalExperience(value: string) {
  return /(?:저는|제가|나는|내가)[^.!?。\n]{0,100}(?:경험|겪|신청|투자|이사|참여|해\s*봤|해\s*본|했을\s*때|살아\s*보|이용\s*해)/u.test(value);
}
