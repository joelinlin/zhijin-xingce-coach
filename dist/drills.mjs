export function calculationItem(kind='add',random=Math.random){
  const pick=(a,b)=>Math.floor(random()*(b-a+1))+a;
  let a,b,prompt,answer;
  if(kind==='subtract'){a=pick(1000,9999);b=pick(100,Math.min(a-1,4999));prompt=`${a} − ${b}`;answer=a-b;}
  else if(kind==='multiply'){a=pick(20,99);b=pick(11,29);prompt=`${a} × ${b}`;answer=a*b;}
  else if(kind==='divide'){b=pick(6,29);answer=pick(12,99);a=b*answer;prompt=`${a} ÷ ${b}`;}
  else if(kind==='percent'){a=pick(10,90)*100;b=pick(1,19)*5;prompt=`${a} 的 ${b}%`;answer=a*b/100;}
  else{a=pick(100,9999);b=pick(100,9999);prompt=`${a} + ${b}`;answer=a+b;}
  return {kind,prompt,answer,explanation:`${prompt} = ${answer}`};
}
export function isCalculationCorrect(value,answer){return String(value).trim()!==''&&Number.isFinite(Number(value))&&Math.abs(Number(value)-answer)<0.000001;}
