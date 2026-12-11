export function containsUnattributedPersonalExperience(value: string) {
  const firstPersonClaim = /(?:저는|제가|나는|내가)[^.!?。\n]{0,100}(?:경험|겪|신청|투자|이사|참여|해\s*봤|해\s*본|했을\s*때|살아\s*보|이용\s*해)/u;
  const recentFirsthandClaim = /(?:최근(?:에)?|얼마\s*전(?:에)?|지난\s*(?:주|달|해|여름|겨울))[^.!?。\n]{0,60}직접[^.!?。\n]{0,100}(?:경험|겪|다녀오|방문|둘러보|사용|신청|구매|투자|참여)[^.!?。\n]{0,60}(?:했|했습|했었|있었|하였|봤|보았)/u;
  return firstPersonClaim.test(value) || recentFirsthandClaim.test(value);
}
