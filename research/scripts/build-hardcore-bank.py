#!/usr/bin/env python3
"""Freeze an EXPERIMENTAL reference-step arithmetic diagnostic bank from public GSM8K solutions.
No model responses are used in selection. Reference-route steps are NOT proven necessary for all solution routes.
Do not change the resulting bank after inference begins. Python 3 stdlib only.
"""
import ast,collections,csv,hashlib,json,math,pathlib,re
BASE=pathlib.Path(__file__).resolve().parent.parent
OUT=BASE/'hardcore';OUT.mkdir(exist_ok=True)
SEED='HARDCORE-GSM8K-FREEZE-2026-10-30-V2-NESTED'
def sha(x):return hashlib.sha256(x.encode()).hexdigest()
def dump(path,obj):path.write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
def validexpr(expr):
 try:
  tree=ast.parse(expr,mode='eval');allow=(ast.Expression,ast.BinOp,ast.Add,ast.Sub,ast.Mult,ast.Div,ast.UnaryOp,ast.USub,ast.UAdd,ast.Constant,ast.Load)
  if not all(type(n) in allow for n in ast.walk(tree)) or len(list(ast.walk(tree)))>30:return None
  if any(isinstance(n,ast.Constant) and (not isinstance(n.value,(int,float)) or isinstance(n.value,bool) or abs(n.value)>1e7) for n in ast.walk(tree)):return None
  value=eval(compile(tree,'<audit>','eval'),{'__builtins__':{}},{})
  if not isinstance(value,(float,int)) or not math.isfinite(value) or abs(value)>1e8:return None
  return tree,float(value)
 except (SyntaxError,ValueError,ZeroDivisionError,OverflowError,TypeError):return None
def goldparse(x):
 s=str(x).replace(',','').strip()
 try:
  if '/' in s:
   a,b=s.split('/');return float(a)/float(b)
  return float(s)
 except:return None
def near_miss(expr, value, salt):
 tree=validexpr(expr)
 if not tree:return None
 root,_=tree
 constants=[n for n in ast.walk(root) if isinstance(n,ast.Constant) and isinstance(n.value,(int,float)) and not isinstance(n.value,bool)]
 if not constants:return None
 # Change exactly one literal while preserving operator structure and approximately the same number of digits.
 # This is a COUNTERFACTUAL CALCULATION, not evidence of a genuinely unnecessary skill.
 idx=int(sha(salt)[:8],16)%len(constants)
 for shift in [1,2,-1,3,-2,5,-3,7]:
  new=ast.parse(expr,mode='eval');nodes=[n for n in ast.walk(new) if isinstance(n,ast.Constant) and isinstance(n.value,(int,float)) and not isinstance(n.value,bool)]
  n=nodes[idx];old=n.value
  v=(old+shift if isinstance(old,int) else round(old+(shift/10 if abs(old)<1 else shift),5))
  if v<0 and old>=0:continue
  n.value=v
  ast.fix_missing_locations(new)
  candidate=ast.unparse(new.body)
  ans=validexpr(candidate)
  if ans and abs(ans[1]-value)>1e-6 and abs(ans[1])<1e8 and candidate!=expr:return candidate,ans[1]
 return None
def norm(s):return set(w for w in re.findall(r'\w+',s.lower()) if len(w)>2)
def jac(a,b):return len(a&b)/len(a|b) if a|b else 0
rows=[json.loads(s) for s in (BASE/'review/target-candidates.jsonl').read_text(encoding='utf8').splitlines() if s]
exposed=set()
for s in (BASE/'review/exploratory-exposures.jsonl').read_text(encoding='utf8').splitlines():
 if s.strip():exposed.update(json.loads(s).get('ids',[]))
exposed.update(json.loads((BASE/'review/v2-target-screen-manifest.json').read_text(encoding='utf8')).get('selected_ids',[]))
protected_questions=set()
for f in ('data/reviewed_main.jsonl','data/reviewed_pilot.jsonl'):
 for s in (BASE/f).read_text(encoding='utf8').splitlines():
  d=json.loads(s);q=d.get('target',{}).get('question') if isinstance(d.get('target'),dict) else None
  q=q or d.get('question')
  if q:protected_questions.add(re.sub(r'\s+',' ',q.strip().lower()))
for r in rows:
 if re.sub(r'\s+',' ',r['question'].strip().lower()) in protected_questions:exposed.add(r['id'])

def nested_route_expression(good, pos, depth):
 """Expand a reference-step numeric operand into an earlier reference-step expression.
 Caution: numeric dependency is a candidate, not independent proof of semantic route necessity.
 """
 current=good[pos]
 if depth==0:return current['expr']
 prior=[]
 for j in range(pos):
  g=good[j]
  if g['position']>=current['position']:continue
  try:
   root=ast.parse(current['expr'],mode='eval')
   matches=[n for n in ast.walk(root) if isinstance(n,ast.Constant) and isinstance(n.value,(float,int)) and abs(n.value-g['gold'])<=1e-9*max(1,abs(n.value))]
   if matches:prior.append((j,g['position']))
  except:continue
 for j,_ in sorted(prior,key=lambda x:x[1],reverse=True):
  previous=nested_route_expression(good,j,depth-1)
  if previous is None:continue
  previousTree=ast.parse(previous,mode='eval').body
  original=ast.parse(current['expr'],mode='eval')
  gold=good[j]['gold']
  class Rep(ast.NodeTransformer):
   done=False
   def visit_Constant(self,node):
    if not self.done and isinstance(node.value,(float,int)) and abs(node.value-gold)<=1e-9*max(1,abs(node.value)):
     self.done=True
     return ast.parse(previous,mode='eval').body
    return node
  rr=Rep();ret=rr.visit(original);ast.fix_missing_locations(ret)
  candidate=ast.unparse(ret.body)
  audit=validexpr(candidate)
  if audit and len(candidate)<190 and abs(audit[1]-current['gold'])<1e-6*max(1,abs(current['gold'])):return candidate
 return None

def choose_harder_reference_steps(good, tid):
 forms=[]
 for pos,g in enumerate(good):
  for depth in (0,1,2):
   expr=nested_route_expression(good,pos,depth)
   if expr and validexpr(expr):forms.append({'expr':expr,'gold':g['gold'],'position':g['position'],'depth':depth})
 # One single-step, one two-step and one three-step if possible. When a depth doesn't exist, fall back
 # to the next different reference-route expression; do not invent a dependency.
 picks=[];seen=set()
 for depth in (0,1,2):
  cand=[x for x in forms if x['depth']==depth and x['expr'] not in seen]
  cand.sort(key=lambda x:(-x['position'] if depth else x['position'],sha(SEED+tid+':'+x['expr'])))
  if not cand:
   cand=[x for x in forms if x['expr'] not in seen]
   cand.sort(key=lambda x:(-x['depth'], -x['position'],sha(SEED+tid+x['expr'])))
  if not cand:return None
  x=cand[0];picks.append(x);seen.add(x['expr'])
 return picks

possible=[]
for r in rows:
 if r['source']!='GSM8K' or r['id'] in exposed:continue
 exps=re.findall(r'<<\s*(.*?)\s*=\s*([-+]?\d+(?:\.\d+)?)\s*>>',r['reference_solution'])
 if len(exps)<4:continue
 gold=goldparse(r.get('gold_answer'))
 if gold is None or not math.isfinite(gold):continue
 good=[]
 for j,(e,g) in enumerate(exps):
  got=validexpr(e)
  if got and any(isinstance(n,ast.BinOp) for n in ast.walk(got[0])) and abs(got[1]-float(g))<1e-5*max(1,abs(float(g))):
   if not any(e==a['expr'] for a in good):good.append({'expr':e,'gold':float(g),'position':j+1})
 if len(good)<3:continue
 # Select increasingly complex reference-route arithmetic where numeric links permit it.
 # Links are inferred from repeated numbers in worked solutions, not independently certified.
 good.sort(key=lambda x:x['position'])
 picked=choose_harder_reference_steps(good,r['id'])
 if not picked:continue
 f=[]
 for j,c in enumerate(picked):
  nm=near_miss(c['expr'],c['gold'],SEED+r['id']+str(j))
  if nm is None:break
  f.append(nm)
 if len(f)<3 or len(set(x[0] for x in f))<3:continue
 possible.append({'r':r,'c':picked,'f':f,'num_steps':len(exps),'tokens':norm(r['question'])})
# Higher-complexity stratum selected independently of any observed new model outcomes.
pool_hi=sorted([x for x in possible if x['num_steps']>=5],key=lambda x:sha(SEED+':HI:'+x['r']['id']))
pool_md=sorted([x for x in possible if x['num_steps']==4],key=lambda x:sha(SEED+':MED:'+x['r']['id']))
selected=[]
for pool,desired in [(pool_hi,90),(pool_md,30)]:
 accepted=0
 for x in pool:
  if any(jac(x['tokens'],y['tokens'])>0.80 for y in selected):continue
  selected.append(x);accepted+=1
  if accepted>=desired:break
 if accepted<desired:raise RuntimeError(f'Insufficient nonduplicate targets {accepted}/{desired}; investigate exclusions')
selected.sort(key=lambda x:sha(SEED+':FINAL:'+x['r']['id']))
# Exactly 24 development, 96 previously-unexposed evaluation items, deterministic and frozen.
dev=selected[:24];eval_=selected[24:]
if len(dev)!=24 or len(eval_)!=96:raise RuntimeError('Wrong sizes')
ALL=[];KEYS=[];REV=[];target_map=[]
for phase,items in (('development',dev),('evaluation',eval_)):
 for item in items:
  r=item['r'];tid=r['id'];tg=goldparse(r['gold_answer'])
  target_map.append({'source_id':tid,'phase':phase,'steps':item['num_steps'],'question_sha256':sha(r['question']),'source_row':r.get('source_row')})
  for typ in ('primary','sample1','sample2','sample3'):
   id=f'{tid}__{typ}'
   ALL.append({'id':id,'phase':phase,'kind':'target','question':r['question'],'sampling':'primary' if typ=='primary' else 'self_consistency'})
   KEYS.append({'id':id,'target_id':tid,'phase':phase,'kind':'target','sample':typ,'gold':tg,'question_sha256':sha(r['question'])})
  for j,(c,f) in enumerate(zip(item['c'],item['f']),1):
   for arm,expr,ans in [('C',c['expr'],c['gold']),('F',f[0],f[1])]:
    id=f'{tid}__{arm}{j}'
    question=f'Calculate exactly using the usual order of operations: {expr}. What is the numerical result?'
    ALL.append({'id':id,'phase':phase,'kind':'probe','question':question,'sampling':'deterministic'})
    KEYS.append({'id':id,'target_id':tid,'phase':phase,'kind':'probe','arm':arm,'gold':ans,'reference_route_position':c['position'] if arm=='C' else None,'question_sha256':sha(question)})
    REV.append({'target':tid,'phase':phase,'id':id,'arm':arm,'formula':expr,'gold':ans,'target_question':r['question'],'reference_solution':r['reference_solution'],'reviewer_necessity':'PENDING','reviewer_route':'PENDING','reviewer_validity':'PENDING','reviewer_difficulty':'PENDING'})
ALL.sort(key=lambda x:sha(SEED+':ORDER:'+x['phase']+x['id']))
priv={'seed':SEED,'status':'AI/AUTOMATIC_DRAFT_UNREVIEWED','target_map':target_map,'records':KEYS}
qbytes=''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in ALL)
(OUT/'questions.jsonl').write_text(qbytes,encoding='utf8');dump(OUT/'private_keys.json',priv)
with (OUT/'probe_review.csv').open('w',encoding='utf8',newline='') as f:
 w=csv.DictWriter(f,fieldnames=REV[0].keys());w.writeheader();w.writerows(REV)
manifest={'kind':'FROZEN_PROSPECTIVE_HARDCORE_ARITHMETIC_ROUTE_STRESS_V1','research_status':'PROSPECTIVE_EXPLORATORY_NOT_CONFIRMATORY','created_date':'2026-10-30','seed':SEED,'source':'GSM8K public test split (possible pretraining contamination)','total_targets':120,'development_targets':24,'evaluation_targets':96,'reference_steps_min':4,'nested_probe_design':'one raw calculation, one nested 2-stage candidate, one nested 3-stage candidate where obtainable','high_5plus':90,'medium_4':30,'n_requests_per_model':1200,'n_probes_per_target':6,'n_target_requests_per_target':4,'n_models_planned':2,'question_sha256':sha(qbytes),'keys_sha256':sha((OUT/'private_keys.json').read_text(encoding='utf8')),'source_candidates_sha256':sha((BASE/'review/target-candidates.jsonl').read_text(encoding='utf8')),'prior_exposure_sha256':sha((BASE/'review/exploratory-exposures.jsonl').read_text(encoding='utf8')),'claim_limits':['Reference-step C is required only for the annotated reference route, not mathematically necessary for all possible routes.','F is a counterfactual calculation with perturbed operands and the same operator structure, not a genuinely unnecessary skill. This tests exact calculation specificity, NOT the original skill-level C-vs-F hypothesis.','Automatically generated questions have not been independently reviewed for validity or difficulty, and may be too easy.','The selected GSM8K test data are public and may be in model pretraining.','Even evaluation phase is prospective exploratory until probe construct validity and analysis plan approved independently.','Do not revise frozen bank in response to model outcomes.']}
dump(OUT/'manifest.json',manifest)
print(json.dumps({'status':'FROZEN','targets':120,'dev':24,'eval':96,'questions':len(ALL),'high':len([x for x in selected if x['num_steps']>=5]),'sha256':manifest['question_sha256'],'review_rows':len(REV)},indent=2))
