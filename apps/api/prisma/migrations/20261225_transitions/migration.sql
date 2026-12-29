CREATE FUNCTION check_deployment_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'INSERT' THEN
   IF NEW.stage <> 'QUEUED' THEN RAISE EXCEPTION 'Deployment must begin queued'; END IF;
   RETURN NEW;
 END IF;
 IF NEW.stage = OLD.stage OR
    (OLD.stage='QUEUED' AND NEW.stage='CLONING') OR
    (OLD.stage='CLONING' AND NEW.stage='BUILDING') OR
    (OLD.stage='BUILDING' AND NEW.stage='STARTING') OR
    (OLD.stage='STARTING' AND NEW.stage='HEALTH_CHECKING') OR
    (OLD.stage='HEALTH_CHECKING' AND NEW.stage='RUNNING') OR
    (OLD.stage='RUNNING' AND NEW.stage IN ('FAILED','STOPPED')) OR
    (OLD.stage='STOPPED' AND NEW.stage IN ('STARTING','FAILED')) OR
    (OLD.stage IN ('QUEUED','CLONING','BUILDING','STARTING','HEALTH_CHECKING') AND
      (NEW.stage IN ('FAILED','CANCELLED') OR (NEW.stage='QUEUED' AND OLD.action='build'))) THEN
   RETURN NEW;
 END IF;
 RAISE EXCEPTION 'Invalid deployment transition from % to %',OLD.stage,NEW.stage;
END $$;
CREATE TRIGGER deployment_transition BEFORE INSERT OR UPDATE OF stage ON "Deployment"
FOR EACH ROW EXECUTE FUNCTION check_deployment_transition();
