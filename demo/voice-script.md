# RiskLens video: script to read aloud

Record each part as its own file on your phone, named as shown, and put them in `demo/voice/`. Natural pace; small mistakes are fine. English or Hindi both count, but it must be your own voice.

The Nexus part (`nexus.m4a`) was written after the Nexus runs, so that it says only what happened. The rules ask for the sentence that starts "My favorite feature about Fireworks Nexus is"; say what is true for you.

## intro.m4a

Infrastructure pull requests hide their worst changes in plain sight. A one line diff that turns on encryption looks harmless. The Terraform plan for it destroys the production database. RiskLens is for the person who has to approve that change.

## load.m4a

This is a real plan, produced by Terraform for a seventeen resource stack. One click, and it is reviewed right here in the browser. Nothing is uploaded. The verdict is block: five critical findings, ranked.

## evidence.m4a

First: the orders database will be destroyed and recreated empty. And here is the proof. Each line is a pointer into the plan, with the value found there. Replacement is forced by storage encrypted, and no final snapshot will be taken. Every citation is resolved against the input again before it is shown. That is what the green ticks mean.

## compared.m4a

Findings are about what is new. Port 443 was already open, so it stays quiet. Postgres and SSH opened to the whole internet are new, so they are critical. And the IAM policy went from two actions on one bucket, to S3 star on everything.

## blast.m4a

Replacing a subnet is never one change. The plan's own reference graph shows four resources hanging off it. Then the bill: about seventeen hundred dollars more each month, with every size cited and the assumptions written down.

## k8s.m4a

Kubernetes manifests work the same way. Before and after go in. A privileged container, a cluster admin binding and a removed network policy come out. So does a volume claim that was deleted while a deployment still mounts it, with the file line that proves it.

## cli.m4a

The same engine is a command line tool for continuous integration. It can write the review as a pull request comment and fail the build on critical findings. A verify command checks a saved review against the plan it claims to describe.

## nexus.m4a

Five features in RiskLens were written through Fireworks Nexus. I connected OpenCode to Nexus with one command, and gave it five tasks. Nexus Auto chose an open model for every request: DeepSeek and GLM. A script ran the tests after each task, and committed only when they passed. All five passed, in about eight minutes. Then I read the code myself and fixed two bugs by hand. My favorite feature about Fireworks Nexus is that I never had to pick a model. It picked for me, and it was fast.

## outro.m4a

RiskLens is a rule engine, not an oracle, and it says so. It is open source under the MIT licence, with a live demo linked from the repository.
