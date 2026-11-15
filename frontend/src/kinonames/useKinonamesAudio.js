import {useEffect,useRef} from 'react';
import {playClockTick,playRoundCue,playKinonamesCue} from '../utils/gameAudio.js';

export function useKinonamesAudio(model,now,{enabled=true,paused=false,revision=0}={}) {
  const started=useRef(''), lastTick=useRef(''), lastConfirm=useRef('');
  const clueKey=model?.clue?`${model.gameId}:${model.history?.length}:${model.clue.word}:${model.clue.count}`:'';
  const clueSeen=useRef(clueKey), revisionSeen=useRef(revision);
  const phaseKey=model?.gameId&&`${model.gameId}:${model.turnId}:${model.phase}`;
  const phaseLimit=model?.phase==='clue'?model.settings?.competitive?.clueSeconds:model?.settings?.competitive?.guessSeconds;
  const confirmation=model?.confirmation||model?.clueRequestConfirmation;
  useEffect(()=>{
    const visible=typeof document==='undefined'||document.visibilityState==='visible';
    if(revisionSeen.current!==revision){
      revisionSeen.current=revision;started.current=phaseKey;clueSeen.current=clueKey;lastTick.current='';lastConfirm.current='';return;
    }
    if(clueSeen.current!==clueKey){
      const previous=clueSeen.current;clueSeen.current=clueKey;
      // Initial snapshots/reconnections do not replay a historical clue.
      if(enabled&&!paused&&visible&&clueKey&&(!previous||previous.split(':')[0]===String(model.gameId)))playKinonamesCue('clue');
    }
    if(!enabled||paused||!Number.isFinite(now)||!phaseKey||model.phase==='finished')return;
    const seconds=model.deadline==null?null:(model.deadline-now)/1000;
    if(started.current!==phaseKey){
      started.current=phaseKey;
      if(seconds!=null&&seconds>phaseLimit-Math.min(8,phaseLimit*.2)&&visible)playRoundCue('minute');
    }
    if(confirmation){
      const left=Math.ceil((confirmation.deadline-now)/1000), key=`${phaseKey}:${confirmation.deadline}:${left}`;
      if(left>0&&left<=3&&lastConfirm.current!==key){lastConfirm.current=key;if(visible)playKinonamesCue('vote');}
    }else if(seconds>0&&seconds<=5){
      const key=`${phaseKey}:${Math.floor(now/250)}`;
      if(lastTick.current!==key){lastTick.current=key;if(visible)playClockTick();}
    }
  },[enabled,paused,revision,now,phaseKey,phaseLimit,model?.deadline,model?.phase,model?.gameId,confirmation?.deadline,clueKey]);
}
